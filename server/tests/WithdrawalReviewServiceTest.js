// ============================================================
// WITHDRAWAL REVIEW RESOLUTION - REAL POSTGRESQL
// ============================================================
//
// CP180.4.1, finding F-1. REVIEW_REQUIRED was a dead end: the
// state machine allowed only an OPERATOR out of it and nothing in
// production could pass that actor, so a withdrawal reaching it
// could never be paid and never be failed.
//
// ---- WHAT THIS SUITE IS REALLY CHECKING ----
// Not that resolution works - that is the easy half. That
// resolution is IMPOSSIBLE to reach by accident. Section F scans
// the whole production tree for a route, a socket handler, a
// hardcoded operator, a magic header or an environment bypass,
// and asserts there is none. The absence of a caller is the
// access control while no operator identity exists, so the
// absence is what has to be tested.
//
// ---- SKIP IS NOT PASS ----
// Sections A-E need PostgreSQL. Section F does not and always
// runs, because "no route reaches this" is answerable from
// source alone.
//
// Run: node server/tests/WithdrawalReviewServiceTest.js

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

const ONE_USDT = 1_000_000;
const START = 100 * ONE_USDT;
const AMOUNT = 10 * ONE_USDT;

console.log("\nWITHDRAWAL REVIEW RESOLUTION\n");

// ============================================================
// PRE-FLIGHT - REDIRECT BEFORE ANY APPLICATION IMPORT
// ============================================================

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

// CP534X.12: the APPLICATION pool - config/database.js's default
// export. The review resolvers, transitionWithdrawal,
// reserveWithdrawal and reconcileWallets are called below with no db,
// so they default to it, and WalletService.credit connects through it
// directly. Taken here, right after the redirect and before the first
// module that imports it, so it is built from the redirected DB_* and
// is in hand for the finally, which ends it BEFORE the drop; left
// open, the drop's backend termination would kill its idle clients
// (57P01), as CP534X.3 saw in TurnTimeoutTest.
const appPool = (await import("../config/database.js")).default;

// ============================================================
section("F. it cannot be reached by accident");
// ============================================================

const reviewSource = executable(
    read("server/wallet/WithdrawalReviewService.js"));

const {
    resolveReviewToPaid,
    resolveReviewToFailed,
    REVIEW_ERROR
} = await import("../wallet/WithdrawalReviewService.js");

check("F0 the extraction is not vacuous",
    /resolveReviewToPaid/.test(reviewSource) &&
    !/CP180\.4\.1/.test(reviewSource));

// ---- F1: NO CALLER ANYWHERE IN PRODUCTION ----
//
// While no operator identity exists, this is the access control.
//
// ---- SCAN NARROWED 13 DEC 2026, NOT RELAXED ----
// The bare `WithdrawalReviewService` alternative was a false
// positive: server/routes/adminWithdrawals.routes.js imports
// `../payments/WithdrawalReviewService.js` - a DIFFERENT module
// (takeWithdrawal / markWithdrawalPaid / markWithdrawalFailed,
// the reviewed admin wiring behind authenticate +
// requirePlatformAdmin) that shares only the basename with this
// file's server/wallet/WithdrawalReviewService.js
// (resolveReviewToPaid / resolveReviewToFailed). The wallet
// resolver is still called by nothing in production: the scan
// now matches the resolver names and the wallet module path, so
// the payments namesake no longer trips it. F1b below pins the
// namesake's wiring so it cannot drift silently.
{
    const roots = ["server", "src", "shared", "scripts"];

    const files = [];

    const walk = (dir) => {

        let entries;

        try {
            entries = fs.readdirSync(
                path.join(REPO_ROOT, dir), { withFileTypes: true });
        } catch {
            return;
        }

        for (const entry of entries) {

            const relative = `${dir}/${entry.name}`;

            if (entry.isDirectory()) {

                if (entry.name === "tests" ||
                    entry.name === "node_modules") {
                    continue;
                }

                walk(relative);
                continue;

            }

            if (/\.(js|mjs)$/.test(entry.name)) {
                files.push(relative);
            }

        }

    };

    for (const root of roots) {
        walk(root);
    }

    const callers = files.filter((file) =>
        file !== "server/wallet/WithdrawalReviewService.js" &&
        /resolveReviewToPaid|resolveReviewToFailed|wallet\/WithdrawalReviewService/
            .test(executable(read(file))));

    check("F1 NO production module calls the review resolver",
        callers.length === 0 && files.length > 50,
        JSON.stringify(callers));

    // The payments namesake is the ONLY other WithdrawalReviewService
    // in production, and it is the reviewed admin wiring: the route
    // imports it from server/payments, never from server/wallet.
    check("F1b the namesake the scan used to trip on is the reviewed "
        + "admin wiring, not this resolver",
        (() => {
            const admin = executable(
                read("server/routes/adminWithdrawals.routes.js"));

            return /from "\.\.\/payments\/WithdrawalReviewService\.js"/
                    .test(admin) &&
                !/wallet\/WithdrawalReviewService/.test(admin) &&
                /authenticate, requirePlatformAdmin/.test(admin);
        })(),
        "adminWithdrawals.routes.js must import the payments module "
        + "behind authenticate + requirePlatformAdmin");

    const routes = fs
        .readdirSync(path.join(REPO_ROOT, "server/routes"))
        .filter((name) => name.endsWith(".js"));

    check("F2 no HTTP route reaches it",
        routes.every((name) =>
            !/resolveReview|wallet\/WithdrawalReviewService/
                .test(executable(read(`server/routes/${name}`)))) &&
        routes.length > 5);

    check("F3 nor any socket handler",
        !/resolveReview|WithdrawalReviewService/
            .test(executable(read("server/server.js"))));
}

check("F4 no hardcoded operator identity",
    !/operatorId\s*=\s*["'][^"']+["']/.test(reviewSource) &&
    !/ADMIN_ID|OPERATOR_ID|SUPERUSER/i.test(reviewSource),
    "a hardcoded id is a fake authorization system");

check("F5 no magic header and no role string from a request",
    !/x-admin|isAdmin|req\.headers|req\.body|req\.user/i
        .test(reviewSource));

check("F6 no environment bypass",
    !/process\.env/.test(reviewSource),
    "an env var is how a value copied between hosts opens a "
    + "money path");

check("F7 it exposes exactly two operations, both fixed-target",
    /export async function resolveReviewToPaid/.test(reviewSource) &&
    /export async function resolveReviewToFailed/
        .test(reviewSource) &&
    !/export async function resolveReview\s*\(/.test(reviewSource),
    "a generic resolver is one argument from being any state");

check("F8 it accepts no amount, user, wallet or balance",
    !/\bamount\b|\buserId\b|\bwalletId\b|balance_before|balance_after/
        .test(reviewSource),
    "those come from the locked withdrawal row");

check("F9 it opens no transaction of its own - the settlement "
    + "service owns it, so the move stays atomic",
    !/BEGIN|COMMIT|ROLLBACK|\.connect\(\)/.test(reviewSource),
    "transition-then-commit-then-pay is what a crash splits");

check("F10 it moves no money itself and writes no ledger row",
    !/UPDATE wallets|INSERT INTO|WalletService|available_balance|locked_balance/
        .test(reviewSource));

check("F11 it sends nothing - no rail is contacted",
    !/fetch\(|axios|http\.request|\.submit\(|resolveProvider/
        .test(reviewSource));

check("F12 the worker still cannot resolve a review - it is "
    + "WORKER-only and names no operator",
    !/OPERATOR|operatorId/.test(executable(
        read("server/payments/PayoutRecoveryWorker.js"))),
    "an automatic resolver is what must not exist");

{
    const { WITHDRAWAL_SEND_IMPLEMENTED } =
        await import("../config/payments.js");

    const { resolveProvider } =
        await import("../payments/payoutProvider.js");

    check("F13 the production gate is untouched and still closed",
        WITHDRAWAL_SEND_IMPLEMENTED === true &&
        resolveProvider().implemented === false);
}

// ---- F14: ARGUMENT VALIDATION, WITHOUT A DATABASE ----
//
// An exploding pool proves the refusals happen before anything is
// reached, not merely before anything is committed.
{
    const exploding = {
        connect: async () => {
            throw new Error("EXPLODING_POOL: connect");
        }
    };

    const noOperator = await resolveReviewToPaid({
        withdrawalId: "11111111-1111-4111-8111-111111111111",
        provider: "NONE",
        providerTxId: "0xabc",
        db: exploding });

    check("F14 a missing operator is refused before any database "
        + "contact",
        noOperator.success === false &&
        noOperator.reason === REVIEW_ERROR.OPERATOR_REQUIRED,
        JSON.stringify(noOperator));

    const noEvidence = await resolveReviewToPaid({
        withdrawalId: "11111111-1111-4111-8111-111111111111",
        operatorId: "op-1",
        provider: "NONE",
        db: exploding });

    check("F15 PAID without both halves of the rail identity is "
        + "refused, also before any contact",
        noEvidence.reason ===
            REVIEW_ERROR.PROVIDER_EVIDENCE_REQUIRED,
        JSON.stringify(noEvidence));

    const blank = await resolveReviewToFailed({
        withdrawalId: "11111111-1111-4111-8111-111111111111",
        operatorId: "   ",
        db: exploding });

    check("F16 a blank operator is not an operator",
        blank.reason === REVIEW_ERROR.OPERATOR_REQUIRED);
}

const offlinePassed = passed;
const offlineFailed = failed;

// ============================================================
// SECTIONS A-E NEED POSTGRESQL
// ============================================================

if (!permission.ok) {

    console.log(`\n  SKIPPED - ${permission.reason}\n`);
    console.log(
        `  ${offlinePassed} offline assertions ran, ` +
        `${offlineFailed} failed.\n` +
        "  NO resolution, accounting or race was exercised.\n" +
        "  This is SKIPPED, not PASS: the ledger row, the balance\n" +
        "  movements and the two-operator race are UNVERIFIED by\n" +
        "  such a run.\n");

    process.exit(offlineFailed === 0 ? 2 : 1);

}

console.log(`\n  scratch database : ${scratch}`);
console.log("  production       : REFUSED\n");

await createScratchDatabase(scratch);

let db = null;

try {

    await migrateScratchDatabase(scratch);

    const WalletService =
        (await import("../services/WalletService.js")).default;

    const { reserveWithdrawal } =
        await import("../payments/WithdrawalService.js");

    const { transitionWithdrawal } =
        await import("./../wallet/WithdrawalSettlementService.js");

    const { WITHDRAWAL_STATE: S, TRANSITION_ACTOR } =
        await import("../payments/WithdrawalStateMachine.js");

    const { reconcileWallets } =
        await import("../wallet/LedgerReconciliation.js");

    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];

    check("A0 every participant is on the scratch database",
        appPool.options.database === scratch &&
        scratch !== productionName &&
        (await appPool.query("SELECT current_database() AS db"))
            .rows[0].db === scratch);

    // CP534X.12: the full proof - database AND the disposable server's
    // identity (cluster_name, port) - for both pools, and a refusal.
    // A0 above only ever recorded a failure and carried on.
    {
        const testProof = await scratchConnectionProof(db, scratch);

        check("A0b this test's pool is on the disposable scratch database",
            testProof.ok, testProof.problems.join("; "));

        const appProof = await scratchConnectionProof(appPool, scratch);

        check("A0c the APPLICATION pool is on the same disposable " +
            "scratch database", appProof.ok, appProof.problems.join("; "));

        if (!testProof.ok || !appProof.ok) {
            throw new Error(
                "REFUSING TO CONTINUE: a pool is not on the scratch database.");
        }
    }

    let seq = 0;
    let keySeq = 0;

    async function inReview() {

        seq += 1;

        const tag = `wrv_${seq}_${Date.now()}`;

        const created = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`]);

        const userId = created.rows[0].id;

        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, 0)`, [userId]);

        // Funded through credit() so a real ledger head exists.
        await WalletService.credit(
            userId, START, "DEPOSIT", null, "Test funding.");

        keySeq += 1;

        const reserved = await reserveWithdrawal(userId, {
            amount: AMOUNT,
            idempotencyKey: `wrv_${keySeq}_${Date.now()}` });

        const id = reserved.withdrawal.id;

        await transitionWithdrawal({
            withdrawalId: id, to: S.SUBMITTING });

        await transitionWithdrawal({
            withdrawalId: id, to: S.SUBMITTED });

        await transitionWithdrawal({
            withdrawalId: id, to: S.REVIEW_REQUIRED });

        return { userId, id };

    }

    const snapshot = async (userId) => {

        const w = await one(
            `SELECT available_balance, locked_balance
             FROM wallets WHERE user_id=$1`, [userId]);

        const head = await one(
            `SELECT balance_after FROM wallet_transactions
             WHERE user_id=$1
             ORDER BY created_at DESC, id DESC LIMIT 1`, [userId]);

        const rows = await one(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id=$1 AND type='WITHDRAW'`, [userId]);

        return {
            available: BigInt(w.available_balance),
            locked: BigInt(w.locked_balance),
            head: BigInt(head.balance_after),
            withdrawRows: rows.n
        };

    };

    // ---- COMPARING SNAPSHOTS WITHOUT JSON ----
    //
    // available, locked and head are BigInt, deliberately: these
    // are minor units and a balance past 2^53 must not be made
    // equal to a different one by rounding. JSON.stringify throws
    // on a BigInt outright - "Do not know how to serialize a
    // BigInt" - so three assertions that compared whole snapshots
    // by stringifying them could never run.
    //
    // Compared field by field instead, with BigInt === BigInt.
    // That is stronger than the stringify it replaces, not merely
    // a workaround: it never leaves BigInt, so nothing is coerced
    // to Number on the way to the comparison.
    const sameSnapshot = (a, b) =>
        a.available === b.available &&
        a.locked === b.locked &&
        a.head === b.head &&
        a.withdrawRows === b.withdrawRows;

    /** Readable detail for a failure. String(), never Number(). */
    const show = (s) => JSON.stringify({
        available: String(s.available),
        locked: String(s.locked),
        head: String(s.head),
        withdrawRows: s.withdrawRows
    });

    const statusOf = async (id) =>
        (await one(`SELECT status FROM withdrawals WHERE id=$1`,
            [id])).status;

    // ========================================================
    section("A. REVIEW_REQUIRED -> PAID");
    // ========================================================

    {
        const w = await inReview();

        const before = await snapshot(w.userId);

        check("A1 the fixture really is in review with funds held",
            await statusOf(w.id) === "REVIEW_REQUIRED" &&
            before.locked === BigInt(AMOUNT) &&
            before.withdrawRows === 0,
            JSON.stringify({ locked: String(before.locked) }));

        const txId = `op_paid_${Date.now()}`;

        const result = await resolveReviewToPaid({
            withdrawalId: w.id,
            operatorId: "operator-7",
            provider: "NONE",
            providerTxId: txId });

        const after = await snapshot(w.userId);

        check("A2 it resolved to PAID",
            result.success === true &&
            await statusOf(w.id) === "PAID",
            JSON.stringify(result));

        check("A3 available is UNCHANGED - the reservation already "
            + "moved it",
            after.available === before.available,
            `${before.available} -> ${after.available}`);

        check("A4 locked fell by exactly the amount",
            after.locked === before.locked - BigInt(AMOUNT));

        check("A5 exactly ONE WITHDRAW ledger row",
            after.withdrawRows === 1);

        const row = await one(
            `SELECT amount, balance_before, balance_after, provider,
                    external_id, reference_id, type
             FROM wallet_transactions
             WHERE user_id=$1 AND type='WITHDRAW'`, [w.userId]);

        check("A6 balance_before is the PREVIOUS LEDGER HEAD",
            BigInt(row.balance_before) === before.head &&
            BigInt(row.balance_after) === before.head - BigInt(AMOUNT),
            `head=${before.head} row=${row.balance_before}`);

        check("A7 the row is negative and carries the rail identity",
            BigInt(row.amount) === -BigInt(AMOUNT) &&
            row.provider === "NONE" &&
            row.external_id === txId &&
            row.reference_id === w.id,
            JSON.stringify(row));

        check("A8 the amount came from the withdrawal row, not a "
            + "caller - nothing named it",
            BigInt(row.amount) === -BigInt(AMOUNT));

        check("A9 reconciliation is clean",
            (await reconcileWallets()).discrepancies
                .filter((d) => d.userId === w.userId).length === 0);

        // ---- A10-A16: THE SAME PAYOUT, CONFIRMED TWICE ----
        //
        // The identity below is REUSED ON PURPOSE. This is the
        // duplicate-payout scenario, not a fixture that forgot to
        // be unique: two operators, each believing they are
        // recording the same real transfer, must produce one
        // ledger row between them.
        //
        // ---- WHY THIS ARRIVES AS A THROW ----
        // The guard is migration 007's UNIQUE index on
        // (provider, external_id), and a database constraint
        // reports itself by raising 23505. transitionWithdrawal
        // ROLLBACKs and rethrows (WithdrawalSettlementService:
        // 315-319), and the review service adds no catch - which
        // is correct, because a unique-violation is not a business
        // refusal the caller can act on, it is the backstop doing
        // its job.
        //
        // The first version of this block called the resolver
        // without catching, so the throw escaped and aborted the
        // suite at this line. The production behaviour was right;
        // the assertion was not written to receive it.
        //
        // Caught here, and then EVERYTHING the rollback promised
        // is asserted - not merely that something was thrown.
        const firstRow = await one(
            `SELECT id, amount, balance_before, balance_after
             FROM wallet_transactions
             WHERE user_id = $1 AND type = 'WITHDRAW'`, [w.userId]);

        const other = await inReview();

        const otherBefore = await snapshot(other.userId);

        let raised = null;

        try {

            await resolveReviewToPaid({
                withdrawalId: other.id,
                operatorId: "operator-7",
                provider: "NONE",
                providerTxId: txId });

        } catch (error) {

            raised = error;

        }

        // ---- CP219: EITHER INDEX, AND NOW THE EARLIER ONE ----
        //
        // This named the LEDGER's unique index, because that was
        // the only guard that could fire: the settlement service
        // validated provider evidence and then discarded it, so
        // withdrawals.provider_tx_id was always NULL and migration
        // 012's unique index on (provider, provider_tx_id)
        // protected nothing.
        //
        // CP219 writes the evidence in the same statement as the
        // status, so that index now fires FIRST - at the withdrawal
        // row, before any ledger row is attempted. That is strictly
        // better and the claim is unchanged: one rail transaction
        // settles one withdrawal, and the DATABASE is what says so.
        //
        // Both are accepted, and A10b pins that it was one of the
        // two rather than some unrelated 23505.
        const REFUSING_INDEXES = [
            "idx_withdrawals_provider_tx",
            "idx_wallet_transactions_external_identity"
        ];

        const refusedBy = raised
            ? REFUSING_INDEXES.find((i) =>
                String(raised.constraint || "").includes(i))
            : null;

        check("A10 the second confirmation of one payout is "
            + "REFUSED by the database, not recorded",
            raised !== null && raised.code === "23505" &&
            Boolean(refusedBy),
            raised
                ? `${raised.code} ${raised.constraint}`
                : "no error was raised - a second row was written");

        check("A10b and the guard that caught it is the withdrawal "
            + "index - the evidence is now actually stored",
            refusedBy === "idx_withdrawals_provider_tx",
            String(refusedBy));

        const otherAfter = await snapshot(other.userId);

        check("A11 the refused withdrawal did not move",
            await statusOf(other.id) === "REVIEW_REQUIRED",
            await statusOf(other.id));

        check("A12 its available is unchanged",
            otherAfter.available === otherBefore.available,
            `${otherBefore.available} -> ${otherAfter.available}`);

        check("A13 its locked is unchanged - the funds are still "
            + "held, not released and not paid",
            otherAfter.locked === otherBefore.locked &&
            otherAfter.locked === BigInt(AMOUNT),
            `${otherBefore.locked} -> ${otherAfter.locked}`);

        check("A14 it wrote NO ledger row, and its head is intact",
            otherAfter.withdrawRows === 0 &&
            otherAfter.head === otherBefore.head,
            JSON.stringify({ rows: otherAfter.withdrawRows }));

        // The rollback must not have disturbed the settlement that
        // legitimately owns this identity.
        const firstAfter = await one(
            `SELECT id, amount, balance_before, balance_after
             FROM wallet_transactions
             WHERE user_id = $1 AND type = 'WITHDRAW'`, [w.userId]);

        check("A15 the FIRST payout's ledger row is untouched",
            firstAfter &&
            firstAfter.id === firstRow.id &&
            String(firstAfter.amount) === String(firstRow.amount) &&
            String(firstAfter.balance_before) ===
                String(firstRow.balance_before) &&
            String(firstAfter.balance_after) ===
                String(firstRow.balance_after),
            JSON.stringify({ before: firstRow, after: firstAfter }));

        check("A16 and exactly one row carries that identity",
            (await one(
                `SELECT COUNT(*)::int AS n FROM wallet_transactions
                 WHERE provider = 'NONE' AND external_id = $1`,
                [txId])).n === 1);

        check("A17 reconciliation is clean for BOTH wallets after "
            + "the refusal",
            (await reconcileWallets()).discrepancies
                .filter((d) =>
                    d.userId === w.userId ||
                    d.userId === other.userId).length === 0);
    }

    // ========================================================
    section("B. REVIEW_REQUIRED -> FAILED");
    // ========================================================

    {
        const w = await inReview();

        const before = await snapshot(w.userId);

        const result = await resolveReviewToFailed({
            withdrawalId: w.id, operatorId: "operator-7" });

        const after = await snapshot(w.userId);

        check("B1 it resolved to FAILED",
            result.success === true &&
            await statusOf(w.id) === "FAILED");

        check("B2 available rose and locked fell by the amount",
            after.available === before.available + BigInt(AMOUNT) &&
            after.locked === before.locked - BigInt(AMOUNT),
            `${before.available}/${before.locked} -> `
            + `${after.available}/${after.locked}`);

        check("B3 NO ledger row, and the head is untouched",
            after.withdrawRows === 0 &&
            after.head === before.head);

        check("B4 reconciliation is clean",
            (await reconcileWallets()).discrepancies
                .filter((d) => d.userId === w.userId).length === 0);
    }

    // ========================================================
    section("C. authority");
    // ========================================================

    {
        const w = await inReview();

        const before = await snapshot(w.userId);

        const worker = await transitionWithdrawal({
            withdrawalId: w.id,
            to: S.PAID,
            actor: TRANSITION_ACTOR.WORKER,
            evidence: { provider: "NONE",
                providerTxId: `worker_${Date.now()}`,
                operatorId: "sneaky" } });

        check("C1 a WORKER cannot resolve a review to PAID",
            worker.success === false &&
            worker.reason === "TRANSITION_ACTOR_NOT_PERMITTED",
            JSON.stringify(worker));

        const workerFail = await transitionWithdrawal({
            withdrawalId: w.id,
            to: S.FAILED,
            actor: TRANSITION_ACTOR.WORKER,
            evidence: { operatorId: "sneaky" } });

        check("C2 nor to FAILED",
            workerFail.success === false &&
            workerFail.reason === "TRANSITION_ACTOR_NOT_PERMITTED");

        const owner = await transitionWithdrawal({
            withdrawalId: w.id,
            to: S.PAID,
            actor: TRANSITION_ACTOR.OWNER,
            ownerId: w.userId,
            evidence: { provider: "NONE",
                providerTxId: `owner_${Date.now()}`,
                operatorId: w.userId } });

        check("C3 the OWNER cannot pay their own withdrawal",
            owner.success === false, JSON.stringify(owner));

        check("C4 nothing moved while all three were refused",
            sameSnapshot(await snapshot(w.userId), before) &&
            await statusOf(w.id) === "REVIEW_REQUIRED",
            `${show(before)} -> ${show(await snapshot(w.userId))}`);

        const noOp = await resolveReviewToPaid({
            withdrawalId: w.id,
            provider: "NONE",
            providerTxId: `x_${Date.now()}` });

        check("C5 the resolver itself refuses without an operator",
            noOp.reason === REVIEW_ERROR.OPERATOR_REQUIRED &&
            await statusOf(w.id) === "REVIEW_REQUIRED");
    }

    // ========================================================
    section("D. concurrency");
    // ========================================================

    {
        const w = await inReview();

        const before = await snapshot(w.userId);

        const results = await Promise.allSettled([
            resolveReviewToPaid({
                withdrawalId: w.id, operatorId: "op-a",
                provider: "NONE",
                providerTxId: `raceA_${Date.now()}` }),
            resolveReviewToPaid({
                withdrawalId: w.id, operatorId: "op-b",
                provider: "NONE",
                providerTxId: `raceB_${Date.now()}` })
        ]);

        const after = await snapshot(w.userId);

        check("D1 exactly one operator moved it",
            results.filter((r) =>
                r.status === "fulfilled" && r.value.success === true)
                .length === 1,
            JSON.stringify(results.map((r) =>
                r.status === "fulfilled"
                    ? r.value.reason || "ok"
                    : "threw")));

        check("D2 exactly ONE WITHDRAW row",
            after.withdrawRows === 1);

        check("D3 locked fell exactly once, available unchanged",
            after.locked === before.locked - BigInt(AMOUNT) &&
            after.available === before.available);
    }

    {
        const w = await inReview();

        const before = await snapshot(w.userId);

        const results = await Promise.allSettled([
            resolveReviewToPaid({
                withdrawalId: w.id, operatorId: "op-a",
                provider: "NONE",
                providerTxId: `mix_${Date.now()}` }),
            resolveReviewToFailed({
                withdrawalId: w.id, operatorId: "op-b" })
        ]);

        const after = await snapshot(w.userId);

        const status = await statusOf(w.id);

        check("D4 a PAID/FAILED race produces one terminal outcome",
            status === "PAID" || status === "FAILED", status);

        check("D5 with the accounting that outcome implies, and no "
            + "double movement",
            status === "PAID"
                ? (after.available === before.available &&
                    after.locked === before.locked - BigInt(AMOUNT) &&
                    after.withdrawRows === 1)
                : (after.available ===
                        before.available + BigInt(AMOUNT) &&
                    after.locked === before.locked - BigInt(AMOUNT) &&
                    after.withdrawRows === 0),
            `${status}: ${after.available}/${after.locked}`);

        check("D6 locked never went negative",
            after.locked >= 0n);

        check("D7 and the second attempt is reported, not applied",
            results.filter((r) =>
                r.status === "fulfilled" && r.value.success === true)
                .length === 1);
    }

    // ========================================================
    section("E. terminal rows stay terminal");
    // ========================================================

    {
        const w = await inReview();

        await resolveReviewToFailed({
            withdrawalId: w.id, operatorId: "op-1" });

        const after = await snapshot(w.userId);

        const again = await resolveReviewToPaid({
            withdrawalId: w.id, operatorId: "op-1",
            provider: "NONE", providerTxId: `after_${Date.now()}` });

        check("E1 a FAILED review cannot later be paid",
            again.success === false &&
            again.reason === REVIEW_ERROR.NOT_IN_REVIEW,
            JSON.stringify(again));

        check("E2 and nothing moved",
            sameSnapshot(await snapshot(w.userId), after),
            `${show(after)} -> ${show(await snapshot(w.userId))}`);

        check("E3 a repeated FAILED resolution is reported, not "
            + "re-applied",
            (await resolveReviewToFailed({
                withdrawalId: w.id, operatorId: "op-1" }))
                .success === false &&
            sameSnapshot(await snapshot(w.userId), after),
            `${show(after)} -> ${show(await snapshot(w.userId))}`);

        check("E4 an unknown withdrawal is refused",
            (await resolveReviewToPaid({
                withdrawalId: "99999999-9999-4999-8999-999999999999",
                operatorId: "op-1", provider: "NONE",
                providerTxId: `none_${Date.now()}` })).reason ===
                REVIEW_ERROR.WITHDRAWAL_NOT_FOUND);

        check("E5 the whole database still balances",
            (await reconcileWallets()).discrepancies.length === 0);

        check("E6 no two WITHDRAW rows share a rail identity",
            (await one(
                `SELECT COUNT(*)::int AS n FROM (
                     SELECT provider, external_id
                     FROM wallet_transactions
                     WHERE type='WITHDRAW'
                     GROUP BY provider, external_id
                     HAVING COUNT(*) > 1) d`)).n === 0);
    }

} finally {

    // CP534X.12: every step runs whatever the earlier ones did, a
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
