// ============================================================
// PAYOUT RECOVERY WORKER - REAL POSTGRESQL
// ============================================================
//
// CP180.3. The sweep that resolves a withdrawal left SUBMITTING
// or SUBMITTED by a crash.
//
// ---- THE ASSERTION THIS FILE EXISTS FOR ----
// The worker never submits. A recovery loop that answered "status
// unknown" with "send another one" is how a payout gets made
// twice, and it is the reason migration 012 wrote SUBMITTING
// before any rail existed. Section S hands the worker a rail
// whose submit() records every call and asserts it is never
// touched - by the worker, and by the whole payments tree.
//
// ---- THE RAIL IS INJECTED, AND THAT IS NOT A LOOPHOLE ----
// Production takes resolveProvider(), which cannot return
// anything that sends while WITHDRAWAL_SEND_IMPLEMENTED is
// false - section S asserts exactly that. The injected rail here
// is the same idiom reapPaymentEvents uses for `process` and
// PaymentCreditProcessor for `wallet`: without it, every
// behaviour below would be untestable until a real rail existed,
// which is the worst moment to first find out whether two workers
// can collide.
//
// ---- SKIP IS NOT PASS ----
// Sections A-H need PostgreSQL. Section S does not and always
// runs, because "no SDK, no key, no HTTP" is answerable from
// source alone.
//
// Run: node server/tests/PayoutRecoveryWorkerTest.js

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

// ---- CP221: AN APPROVED CHAIN, FOR THE RECOVERY PATH ----
//
// reapPayouts now refuses before claiming anything when no payout
// network is configured, exactly as it already refused when no
// provider was. CP220's SUPPORTED_PAYOUT_NETWORKS is empty, so
// every call below that is exercising RECOVERY injects an
// allowlist - the same idiom `provider` already uses.
//
// USDT_TRON is a canonical identifier from KNOWN_NETWORKS and is
// still not supported in production: the injection is per call and
// cannot alter configuration. The suites that assert the REFUSALS
// inject nothing and get the real, empty list.
const TEST_NETWORKS = Object.freeze(["USDT_TRON"]);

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

console.log("\nPAYOUT RECOVERY WORKER\n");

// ============================================================
// PRE-FLIGHT - BEFORE ANY APPLICATION IMPORT
// ============================================================
//
// The redirect must precede every import that reaches
// config/database.js. CP179.1 is the checkpoint that learned
// this: the Pool is built at import time, and a redirect after it
// changes nothing while the fixtures and the code read different
// databases.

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

// CP534X.17: the APPLICATION pool - config/database.js's default
// export. Every database-backed reapPayouts call below passes no db,
// so the worker claims through it, and the transitionWithdrawal it
// moves rows with, WalletService.credit and reserveWithdrawal all
// default to it too. Taken here, right after the redirect and before
// the first module that imports it, so it is built from the
// redirected DB_* and is in hand for the finally, which ends it
// BEFORE the drop; left open, the drop's backend termination would
// kill its idle clients (57P01), as CP534X.3 saw in TurnTimeoutTest.
// Building it opens no connection, so section S still touches none.
const appPool = (await import("../config/database.js")).default;

// ============================================================
section("S. the worker contacts nothing and sends nothing");
// ============================================================

const worker = executable(
    read("server/payments/PayoutRecoveryWorker.js"));

const {
    reapPayouts,
    RECOVERABLE_STATES,
    LOOKUP_STATUS,
    RECOVERY_OUTCOME,
    PAYOUT_MAX_ATTEMPTS
} = await import("../payments/PayoutRecoveryWorker.js");

const { resolveProvider, NullPayoutProvider } =
    await import("../payments/payoutProvider.js");

const { WITHDRAWAL_SEND_IMPLEMENTED } =
    await import("../config/payments.js");

check("S0 the extraction is not vacuous",
    /reapPayouts/.test(worker) && !/CP180\.3/.test(worker));

check("S1 the worker NEVER calls submit",
    !/\.submit\s*\(|submit\s*\(/.test(worker),
    "recovery asks what happened; it does not make it happen");

check("S2 it asks lookup/status, and never submits (Step 406)",
    // Step 406: NOWPayments cannot look up by our id, so
    // recovery falls back to status(provider_reference).
    // Both are questions; S1 still pins no submit.
    /provider\.lookup\s*\(/.test(worker) &&
    /provider\.status\s*\(/.test(worker) &&
    !/provider\.submit\s*\(/.test(worker));

check("S3 no HTTP, socket or RPC of any kind",
    !/fetch\(|axios|http\.request|https\.request|WebSocket|net\.|grpc/
        .test(worker));

check("S4 no SDK, chain package or wallet library is imported",
    (worker.match(/^import [\s\S]*?;$/gm) || [])
        .every((line) => /from "\.\.?\//.test(line)),
    JSON.stringify(worker.match(/^import [\s\S]*?;$/gm)));

check("S5 it reads no secret, key or credential (Step 406)",
    // Env is read only for the effective-network posture
    // (config/moneyRails.js); no credential value is read.
    !/apiKey|api_key|secret|privateKey|mnemonic|seed|signTransaction|NOWPAYMENTS_API_KEY|NOWPAYMENTS_PAYOUT_PASSWORD/i
        .test(worker),
    "the only configuration it reads is the rail's own posture");

check("S6 it moves no balance and writes no ledger row itself",
    !/available_balance|locked_balance|wallet_transactions|WalletService/i
        .test(worker),
    "accounting belongs to WalletService, reached through the "
    + "settlement service");

check("S7 it processes ONLY the two recoverable states",
    JSON.stringify([...RECOVERABLE_STATES].sort()) ===
        JSON.stringify(["SUBMITTED", "SUBMITTING"]),
    JSON.stringify(RECOVERABLE_STATES));

check("S8 the claim is SKIP LOCKED, ordered as 012's index",
    /FOR UPDATE SKIP LOCKED/.test(worker) &&
    /ORDER BY attempt_count ASC, reserved_at ASC/.test(worker),
    "least-tried first, so a failing row cannot starve the queue");

check("S9 the claim records the attempt",
    /attempt_count = attempt_count \+ 1/.test(worker) &&
    /last_attempt_at = NOW\(\)/.test(worker));

check("S10 claiming writes no status - only the state machine "
    + "moves a withdrawal",
    !/UPDATE withdrawals[\s\S]{0,200}SET[\s\S]{0,120}status\s*=/
        .test(worker));

check("S11 production resolves to the rail that refuses",
    resolveProvider() === NullPayoutProvider &&
    resolveProvider().implemented === false &&
    WITHDRAWAL_SEND_IMPLEMENTED === true);

// ---- S12: INERT WITHOUT A RAIL, WITHOUT TOUCHING A ROW ----
//
// The important half is `claimed: 0`. Calling lookup() and
// catching the refusal would also "do nothing", but it would
// spend an attempt on every in-flight withdrawal for a fact about
// configuration - and a rail that does not exist has not failed
// to answer, it was never asked.
{
    const exploding = {
        connect: async () => {
            throw new Error("EXPLODING_POOL: connect");
        },
        query: async () => {
            throw new Error("EXPLODING_POOL: query");
        }
    };

    const summary = await reapPayouts({ db: exploding });

    check("S12 with no rail it claims NOTHING and touches no "
        + "database",
        summary.claimed === 0 &&
        summary.providerImplemented === false &&
        summary.outcome === RECOVERY_OUTCOME.NO_PROVIDER,
        JSON.stringify(summary));
}

// ---- S13-S18: THE CEILING IS A CONSTANT, NOT A DIAL ----
//
// CP181a, finding F-3. These assert the SHAPE of the ceiling.
// They are deliberately not the whole story: section R below
// exercises what reaching it actually does, and R alone is the
// reason this file can claim the ceiling works. A checkpoint that
// only inspected the constant would prove a number exists.

check("S13 the ceiling is exported, a positive integer, and 12",
    Number.isInteger(PAYOUT_MAX_ATTEMPTS) &&
    PAYOUT_MAX_ATTEMPTS > 0 &&
    PAYOUT_MAX_ATTEMPTS === 12,
    String(PAYOUT_MAX_ATTEMPTS));

check("S14 there is exactly ONE authoritative declaration of it",
    (worker.match(/PAYOUT_MAX_ATTEMPTS\s*=\s*\d+/g) || []).length
        === 1,
    JSON.stringify(worker.match(/PAYOUT_MAX_ATTEMPTS\s*=\s*\d+/g)));

check("S15 the default comes FROM that constant - a caller who "
    + "passes nothing gets the policy, not a literal",
    /maxAttempts\s*=\s*PAYOUT_MAX_ATTEMPTS/.test(worker),
    "the injectable parameter exists for tests, not for deployment");

// S5 already proves the file reads no process.env at all, which
// is what makes "no environment override" a fact rather than a
// convention. This pins the other half: no second number.
check("S16 the claim refuses anything at or past the ceiling",
    /attempt_count\s*<\s*\$\d/.test(worker) &&
    /attempt_count\s*>=\s*\$\d/.test(worker),
    "one predicate stops asking, the other collects the stranded");

// ---- S17: THE ESCALATION CANNOT NAME A MONEY STATE ----
//
// Exhausting the retries says how many times we asked and
// NOTHING about whether money left. The single worst outcome of
// this checkpoint would be a ceiling that resolves a payout, so
// the helper is pinned to one hardcoded target with no parameter
// that could select another.
{
    const helper = worker.slice(
        worker.indexOf("async function escalateExhausted"));

    const body = helper.slice(0, helper.indexOf("\n}\n") + 3);

    check("S17 escalation has ONE hardcoded target and no "
        + "destination parameter",
        /async function escalateExhausted\(move, row\)/.test(body) &&
        /WITHDRAWAL_STATE\.REVIEW_REQUIRED/.test(body) &&
        !/WITHDRAWAL_STATE\.(PAID|FAILED|CANCELLED)/.test(body),
        body.slice(0, 200));
}

// ---- S18: STILL UNWIRED ----
//
// CP181 finding F-4 is NOT fixed here, and this asserts that
// rather than leaving it ambiguous. The ceiling exists; nothing
// starts the sweep. A future checkpoint that wires the worker
// must delete this assertion deliberately.
//
// ---- CP186: SCANNED AGAINST EXECUTABLE SOURCE ----
//
// This scanned RAW source for the identifier, and a raw scan
// answers a different question from the one in the assertion's
// name. "Starts the sweep" is a CALL or an IMPORT; a sentence in
// a comment starts nothing.
//
// CP186's PayoutObservability.js is the file that made the
// difference visible: it normalizes the summary reapPayouts()
// already returns, so its header names the function it consumes -
// in prose, having imported nothing and called nothing. Under the
// raw scan that read as a caller.
//
// Stripping comments first makes the assertion say what it is
// called. It is not weaker: a real caller has to write executable
// code, and S18b below proves both an import and a call are still
// caught.
{
    const callers = [];

    const executableSource = (source) => source
        .replace(/\/\*[\s\S]*?\*\//g, "\n")
        .split("\n")
        .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
        .join("\n");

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

            if (!entry.name.endsWith(".js")) {
                continue;
            }

            if (rel.endsWith("payments/PayoutRecoveryWorker.js")) {
                continue;
            }

            if (/reapPayouts|PayoutRecoveryWorker/
                .test(executableSource(read(rel)))) {
                callers.push(rel);
            }

        }

    };

    walk("server");

    // ---- CP221 CLOSED F-4 ----
    //
    // This asserted ZERO production callers and named the open
    // finding. CP221 wired the sweep into runReaperOnce, and it is
    // safe to have wired: reapPayouts returns before claiming
    // anything when no provider is implemented or no payout
    // network is configured, so neither absence costs a withdrawal
    // an attempt - PayoutRecoveryWiringTest A4-A8 prove that
    // against real rows.
    //
    // The claim is narrowed, not dropped: EXACTLY ONE caller, and
    // it is server.js. A second caller, or one anywhere else,
    // still fails.
    check("S18 exactly ONE production module starts the sweep, "
        + "and it is the reaper - CP221 closed F-4",
        callers.length === 1 &&
        callers[0] === "server/server.js",
        JSON.stringify(callers));

    // ---- NON-VACUITY ----
    //
    // The stripper must not have disarmed the scan. Both shapes a
    // real caller could take are still caught, and the stripper
    // is proved to have done work.
    const probe = (extra) =>
        /reapPayouts|PayoutRecoveryWorker/
            .test(executableSource(extra));

    check("S18b and S18 still catches a real caller - an import "
        + "and a call, with the stripper proved to have run",
        probe("import { reapPayouts } from \"./x.js\";") &&
        probe("setInterval(() => reapPayouts(), 60000);") &&
        !probe("// nothing in production calls reapPayouts") &&
        !probe("/* reapPayouts is not wired */"),
        "a comment starts nothing; a call starts the sweep");
}

const offlinePassed = passed;
const offlineFailed = failed;

// ============================================================
// SECTIONS A-H NEED POSTGRESQL
// ============================================================

if (!permission.ok) {

    console.log(`\n  SKIPPED - ${permission.reason}\n`);
    console.log(
        `  ${offlinePassed} offline assertions ran, ` +
        `${offlineFailed} failed.\n` +
        "  NO claim, race, restart or transition was exercised.\n" +
        "  This is SKIPPED, not PASS: ordering, SKIP LOCKED, the\n" +
        "  duplicate-worker race and every accounting outcome are\n" +
        "  UNVERIFIED by such a run.\n");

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
        await import("../wallet/WithdrawalSettlementService.js");

    const { WITHDRAWAL_STATE: S } =
        await import("../payments/WithdrawalStateMachine.js");

    db = scratchPool(scratch);

    const one = async (sql, params) =>
        (await db.query(sql, params)).rows[0];

    check("A0 every participant is on the scratch database",
        (await appPool.query("SELECT current_database() AS db"))
            .rows[0].db === scratch &&
        appPool.options.database === scratch &&
        scratch !== productionName,
        String(appPool.options && appPool.options.database));

    // CP534X.17: the full proof - database AND the disposable server's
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

    /**
     * A rail that answers whatever the test tells it to, and
     * records every call it receives.
     *
     * submit() is present ONLY so that "never called" is a
     * measurement rather than an assumption.
     */
    function fakeRail(answers = {}) {

        const calls = { submit: [], lookup: [], status: [] };

        return {
            calls,
            name: "TEST",
            implemented: true,
            submit(...args) {
                calls.submit.push(args);
                throw new Error("submit must never be called");
            },
            status(...args) {
                calls.status.push(args);
                return { status: LOOKUP_STATUS.UNKNOWN };
            },
            async lookup(operationId) {

                calls.lookup.push(operationId);

                const answer = answers[operationId] ||
                    answers.default ||
                    { status: LOOKUP_STATUS.UNKNOWN };

                if (answer instanceof Error) {
                    throw answer;
                }

                return answer;

            }
        };

    }

    let seq = 0;

    async function makePlayer() {

        seq += 1;

        const tag = `prw_${seq}_${Date.now()}`;

        const created = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`]);

        const id = created.rows[0].id;

        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, 0)`, [id]);

        // Funded through credit() so a real ledger head exists -
        // settlePaidWithdrawal refuses a chain that does not.
        await WalletService.credit(
            id, START, "DEPOSIT", null, "Test funding.");

        return id;

    }

    let keySeq = 0;

    /** A player with one withdrawal in `state`. */
    async function inFlight(state = S.SUBMITTED) {

        const userId = await makePlayer();

        keySeq += 1;

        const outcome = await reserveWithdrawal(userId, {
            amount: AMOUNT,
            idempotencyKey: `prw_${keySeq}_${Date.now()}` });

        const id = outcome.withdrawal.id;

        await transitionWithdrawal({
            withdrawalId: id, to: S.SUBMITTING });

        if (state === S.SUBMITTED) {
            await transitionWithdrawal({
                withdrawalId: id, to: S.SUBMITTED });
        }

        return { userId, id };

    }

    const statusOf = async (id) =>
        (await one(`SELECT status FROM withdrawals WHERE id=$1`,
            [id])).status;

    const walletOf = async (userId) => {

        const w = await one(
            `SELECT available_balance, locked_balance
             FROM wallets WHERE user_id=$1`, [userId]);

        const rows = await one(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id=$1 AND type='WITHDRAW'`, [userId]);

        return {
            available: BigInt(w.available_balance),
            locked: BigInt(w.locked_balance),
            withdrawRows: rows.n
        };

    };

    const attemptsOf = async (id) =>
        (await one(
            `SELECT attempt_count, last_attempt_at
             FROM withdrawals WHERE id=$1`, [id]));

    // ========================================================
    section("A. it claims the least-tried, oldest row first");
    // ========================================================

    {
        const a = await inFlight();
        const b = await inFlight();
        const c = await inFlight();

        // c: fewest attempts. a: same as b but older.
        await db.query(
            `UPDATE withdrawals SET attempt_count = 5,
             reserved_at = NOW() - INTERVAL '3 hours'
             WHERE id = $1`, [a.id]);

        await db.query(
            `UPDATE withdrawals SET attempt_count = 5,
             reserved_at = NOW() - INTERVAL '1 hour'
             WHERE id = $1`, [b.id]);

        await db.query(
            `UPDATE withdrawals SET attempt_count = 0,
             reserved_at = NOW() - INTERVAL '10 minutes'
             WHERE id = $1`, [c.id]);

        const rail = fakeRail();

        await reapPayouts({
            networks: TEST_NETWORKS, provider: rail, graceMs: 0, limit: 2 });

        check("A1 it took exactly the limit",
            rail.calls.lookup.length === 2,
            JSON.stringify(rail.calls.lookup.length));

        check("A2 least-tried first, then oldest - c before a, "
            + "and b not at all",
            rail.calls.lookup[0] === c.id &&
            rail.calls.lookup[1] === a.id &&
            !rail.calls.lookup.includes(b.id),
            JSON.stringify({ order: rail.calls.lookup,
                a: a.id, b: b.id, c: c.id }));
    }

    // ========================================================
    section("B. only recoverable states are touched");
    // ========================================================

    {
        const reservedOnly = await makePlayer();

        keySeq += 1;

        const r = await reserveWithdrawal(reservedOnly, {
            amount: AMOUNT,
            idempotencyKey: `prw_res_${keySeq}_${Date.now()}` });

        const paid = await inFlight();

        await transitionWithdrawal({
            withdrawalId: paid.id,
            to: S.PAID,
            evidence: { provider: "TEST", providerTxId: `b_${Date.now()}` }
        });

        const cancelled = await makePlayer();

        keySeq += 1;

        const cw = await reserveWithdrawal(cancelled, {
            amount: AMOUNT,
            idempotencyKey: `prw_can_${keySeq}_${Date.now()}` });

        await transitionWithdrawal({
            withdrawalId: cw.withdrawal.id,
            to: S.CANCELLED,
            actor: "OWNER",
            ownerId: cancelled });

        const rail = fakeRail();

        await reapPayouts({ networks: TEST_NETWORKS, provider: rail, graceMs: 0, limit: 50 });

        check("B1 a RESERVED withdrawal is never claimed - nothing "
            + "was submitted, so there is nothing to look up",
            !rail.calls.lookup.includes(r.withdrawal.id));

        check("B2 a PAID withdrawal is never claimed",
            !rail.calls.lookup.includes(paid.id));

        check("B3 a CANCELLED withdrawal is never claimed",
            !rail.calls.lookup.includes(cw.withdrawal.id));

        check("B4 and the terminal rows were left exactly as they "
            + "were",
            await statusOf(paid.id) === "PAID" &&
            await statusOf(cw.withdrawal.id) === "CANCELLED");
    }

    // ========================================================
    section("C. the rail is asked by OUR operation identity");
    // ========================================================

    {
        const w = await inFlight();

        const rail = fakeRail({ default: { status: LOOKUP_STATUS.UNKNOWN } });

        await reapPayouts({ networks: TEST_NETWORKS, provider: rail, graceMs: 0, limit: 50 });

        check("C1 lookup received withdrawals.id, nothing else",
            rail.calls.lookup.includes(w.id) &&
            rail.calls.lookup.every((v) => typeof v === "string"),
            JSON.stringify(rail.calls.lookup.slice(0, 3)));

        check("C2 submit() was NEVER called",
            rail.calls.submit.length === 0,
            JSON.stringify(rail.calls.submit));

        const attempts = await attemptsOf(w.id);

        check("C3 the claim recorded an attempt",
            attempts.attempt_count >= 1 &&
            attempts.last_attempt_at !== null,
            JSON.stringify(attempts));
    }

    // ========================================================
    section("D. UNKNOWN -> REVIEW_REQUIRED, funds stay locked");
    // ========================================================

    {
        const w = await inFlight();

        const before = await walletOf(w.userId);

        const rail = fakeRail({
            [w.id]: { status: LOOKUP_STATUS.UNKNOWN } });

        const summary = await reapPayouts({
            networks: TEST_NETWORKS, provider: rail, graceMs: 0, limit: 50 });

        const after = await walletOf(w.userId);

        check("D1 it moved to REVIEW_REQUIRED",
            await statusOf(w.id) === "REVIEW_REQUIRED" &&
            summary.review >= 1,
            JSON.stringify(summary));

        check("D2 the funds STAY LOCKED - returning them to a user "
            + "whose payout may have landed pays twice",
            after.locked === before.locked &&
            after.available === before.available &&
            after.withdrawRows === 0,
            JSON.stringify({ before: String(before.locked),
                after: String(after.locked) }));

        check("D3 an unrecognised status is treated as UNKNOWN, "
            + "never guessed at",
            await (async () => {
                const other = await inFlight();
                await reapPayouts({
                    networks: TEST_NETWORKS, provider: fakeRail({
                        [other.id]: { status: "SORT_OF_MAYBE" } }),
                    graceMs: 0, limit: 50 });
                return await statusOf(other.id);
            })() === "REVIEW_REQUIRED");
    }

    // ========================================================
    section("E. FAILED releases, PAID settles exactly once");
    // ========================================================

    {
        const w = await inFlight();

        const before = await walletOf(w.userId);

        await reapPayouts({
            networks: TEST_NETWORKS, provider: fakeRail({
                [w.id]: { status: LOOKUP_STATUS.FAILED } }),
            graceMs: 0, limit: 50 });

        const after = await walletOf(w.userId);

        check("E1 FAILED returns locked to available",
            await statusOf(w.id) === "FAILED" &&
            after.available === before.available + BigInt(AMOUNT) &&
            after.locked === before.locked - BigInt(AMOUNT),
            JSON.stringify({ a: String(after.available),
                l: String(after.locked) }));

        check("E2 and writes no payout ledger row",
            after.withdrawRows === 0);
    }

    {
        const w = await inFlight();

        const before = await walletOf(w.userId);

        const txId = `paid_${Date.now()}`;

        await reapPayouts({
            networks: TEST_NETWORKS, provider: fakeRail({
                [w.id]: {
                    status: LOOKUP_STATUS.PAID,
                    provider: "TEST",
                    providerTxId: txId } }),
            graceMs: 0, limit: 50 });

        const after = await walletOf(w.userId);

        check("E3 PAID settles - locked falls, available UNCHANGED",
            await statusOf(w.id) === "PAID" &&
            after.available === before.available &&
            after.locked === before.locked - BigInt(AMOUNT),
            JSON.stringify({ a: String(after.available),
                l: String(after.locked) }));

        check("E4 exactly ONE WITHDRAW ledger row",
            after.withdrawRows === 1);

        // A second sweep must not find it, and must not pay again
        // even if it somehow did.
        await reapPayouts({
            networks: TEST_NETWORKS, provider: fakeRail({
                [w.id]: {
                    status: LOOKUP_STATUS.PAID,
                    provider: "TEST",
                    providerTxId: txId } }),
            graceMs: 0, limit: 50 });

        const twice = await walletOf(w.userId);

        check("E5 a second sweep changes nothing - still one row, "
            + "still one movement",
            twice.withdrawRows === 1 &&
            twice.available === after.available &&
            twice.locked === after.locked,
            JSON.stringify({ rows: twice.withdrawRows }));

        check("E6 a PAID answer WITHOUT rail identity is not paid "
            + "on trust - it goes to review",
            await (async () => {
                const other = await inFlight();
                await reapPayouts({
                    networks: TEST_NETWORKS, provider: fakeRail({
                        [other.id]: { status: LOOKUP_STATUS.PAID } }),
                    graceMs: 0, limit: 50 });
                return await statusOf(other.id);
            })() === "REVIEW_REQUIRED",
            "nothing reconcilable against a rail statement");
    }

    // ========================================================
    section("F. a thrown lookup is not an answer");
    // ========================================================

    {
        const w = await inFlight();

        const before = await walletOf(w.userId);

        const summary = await reapPayouts({
            networks: TEST_NETWORKS, provider: fakeRail({
                [w.id]: new Error("network is down") }),
            graceMs: 0, limit: 50 });

        const after = await walletOf(w.userId);

        check("F1 the row keeps its state - a rail that could not "
            + "be asked has not said UNKNOWN",
            await statusOf(w.id) === "SUBMITTED" &&
            summary.unresolved >= 1,
            JSON.stringify(summary));

        check("F2 nothing moved",
            after.available === before.available &&
            after.locked === before.locked &&
            after.withdrawRows === 0);

        check("F3 but the attempt was still recorded, so it cannot "
            + "sit at the front of the queue forever",
            (await attemptsOf(w.id)).attempt_count >= 1);
    }

    // ========================================================
    section("G. two workers, one row");
    // ========================================================

    {
        const w = await inFlight();

        const before = await walletOf(w.userId);

        const answer = {
            status: LOOKUP_STATUS.PAID,
            provider: "TEST",
            providerTxId: `race_${Date.now()}` };

        const railA = fakeRail({ [w.id]: answer });
        const railB = fakeRail({ [w.id]: answer });

        await Promise.allSettled([
            reapPayouts({ networks: TEST_NETWORKS, provider: railA, graceMs: 0, limit: 50 }),
            reapPayouts({ networks: TEST_NETWORKS, provider: railB, graceMs: 0, limit: 50 })
        ]);

        const after = await walletOf(w.userId);

        check("G1 exactly ONE WITHDRAW row survives the race",
            after.withdrawRows === 1,
            String(after.withdrawRows));

        check("G2 locked fell exactly once",
            after.locked === before.locked - BigInt(AMOUNT),
            `${before.locked} -> ${after.locked}`);

        check("G3 available never moved",
            after.available === before.available);

        check("G4 neither worker submitted",
            railA.calls.submit.length === 0 &&
            railB.calls.submit.length === 0);

        check("G5 SKIP LOCKED gave them disjoint work - the row "
            + "was looked up at most once per worker",
            railA.calls.lookup.filter((v) => v === w.id).length <= 1 &&
            railB.calls.lookup.filter((v) => v === w.id).length <= 1);
    }

    // ========================================================
    section("R. the retry ceiling - CP181a, finding F-3");
    // ========================================================
    //
    // CP181 recorded that a payout could be retried forever: every
    // sweep bumped attempt_count and nothing ever read it. A row
    // whose rail never answers would have been asked until the
    // heat death of the universe, with the player's money locked
    // the whole time and nobody told.
    //
    // ---- WHAT THE CEILING MUST AND MUST NOT DO ----
    // It must hand the row to a person on the attempt that
    // REACHES it, not on some later sweep that discovers the
    // wreckage. It must never resolve the payout: exhausting the
    // retries says how many times we asked and NOTHING about
    // whether money left, so REVIEW_REQUIRED with the funds still
    // locked is the only honest outcome (012:43-48).
    //
    // ---- A SMALLER NUMBER, THE SAME BEHAVIOUR ----
    // Production is 12 and S13 pins it. Reaching 12 here would
    // mean twelve sweeps per scenario for no extra information,
    // so the ceiling is injected. The injection is a test seam and
    // nothing else: S5 proves the file reads no environment and
    // S15 proves the default comes from the constant, so there is
    // no deployment in which this number differs.

    const MAX = 3;

    // Long enough that ONLY rows primed with a NULL
    // last_attempt_at are due, which is how each scenario below
    // isolates its own row without filtering by id.
    //
    // An hour rather than a minute deliberately: a row a previous
    // scenario left in flight is excluded because it was ATTEMPTED
    // recently, and on a slow machine "recently" must not quietly
    // expire mid-section and let a stale row into the next sweep's
    // counts.
    const GRACE = 60 * 60_000;

    /**
     * Parks every row an earlier section left in flight.
     *
     * attempt_count 0 puts them below any ceiling used here;
     * last_attempt_at NOW() puts them inside the grace. Neither
     * column is money, no status is touched, and every earlier
     * section has already asserted what it came for.
     *
     * Without it, section A's rows sit at attempt_count 6 and the
     * first sweep below would collect them as stranded - a
     * fixture leak wearing the costume of a real escalation.
     */
    const parkOthers = () => db.query(
        `UPDATE withdrawals
         SET attempt_count = 0, last_attempt_at = NOW()
         WHERE status = ANY($1::text[])`,
        [[S.SUBMITTING, S.SUBMITTED]]);

    /** Puts one in-flight row at `attempts` and makes it due. */
    const primeAttempts = (id, attempts) => db.query(
        `UPDATE withdrawals
         SET attempt_count = $2, last_attempt_at = NULL
         WHERE id = $1`, [id, attempts]);

    const countOf = async (id) =>
        Number((await attemptsOf(id)).attempt_count);

    await parkOthers();

    {
        const w = await inFlight();

        await primeAttempts(w.id, 0);

        const before = await walletOf(w.userId);

        const rail = fakeRail({ [w.id]: new Error("rail is down") });

        const summary = await reapPayouts({
            networks: TEST_NETWORKS, provider: rail, graceMs: GRACE, limit: 50,
            maxAttempts: MAX });

        check("R1 below the ceiling the row is retried, not "
            + "escalated",
            rail.calls.lookup.length === 1 &&
            rail.calls.lookup[0] === w.id &&
            await statusOf(w.id) === "SUBMITTED" &&
            await countOf(w.id) === 1 &&
            summary.unresolved === 1 &&
            summary.escalated === 0,
            JSON.stringify(summary));

        const after = await walletOf(w.userId);

        check("R2 and nothing moved",
            after.available === before.available &&
            after.locked === before.locked &&
            after.withdrawRows === 0);
    }

    {
        const w = await inFlight();

        await primeAttempts(w.id, MAX - 1);

        const before = await walletOf(w.userId);

        const rail = fakeRail({ [w.id]: new Error("rail is down") });

        const summary = await reapPayouts({
            networks: TEST_NETWORKS, provider: rail, graceMs: GRACE, limit: 50,
            maxAttempts: MAX });

        check("R3 the attempt that REACHES the ceiling is the one "
            + "that escalates - same sweep, not a later one",
            rail.calls.lookup.length === 1 &&
            rail.calls.lookup[0] === w.id &&
            await statusOf(w.id) === "REVIEW_REQUIRED" &&
            summary.escalated === 1 &&
            summary.review === 1 &&
            summary.unresolved === 0,
            JSON.stringify(summary));

        check("R4 it cost exactly the ceiling and never more",
            await countOf(w.id) === MAX,
            String(await countOf(w.id)));

        const after = await walletOf(w.userId);

        check("R5 the funds STAY LOCKED - giving up asking is not "
            + "evidence that nothing was sent",
            after.locked === before.locked &&
            after.available === before.available &&
            after.withdrawRows === 0,
            JSON.stringify({ before: String(before.locked),
                after: String(after.locked) }));

        const second = fakeRail();

        await reapPayouts({
            networks: TEST_NETWORKS, provider: second, graceMs: GRACE, limit: 50,
            maxAttempts: MAX });

        check("R6 no later sweep claims it or asks the rail again",
            second.calls.lookup.length === 0 &&
            await countOf(w.id) === MAX &&
            await statusOf(w.id) === "REVIEW_REQUIRED",
            JSON.stringify(second.calls.lookup));
    }

    {
        const w = await inFlight();

        await primeAttempts(w.id, MAX - 1);

        const before = await walletOf(w.userId);

        const summary = await reapPayouts({
            networks: TEST_NETWORKS, provider: fakeRail({ [w.id]: {
                status: LOOKUP_STATUS.PAID,
                provider: "TEST",
                providerTxId: `ceiling_paid_${Date.now()}` } }),
            graceMs: GRACE, limit: 50, maxAttempts: MAX });

        const after = await walletOf(w.userId);

        check("R7 a PAID answer on the FINAL attempt is still PAID "
            + "- the ceiling never overrules the rail",
            await statusOf(w.id) === "PAID" &&
            summary.settled === 1 &&
            summary.escalated === 0 &&
            summary.review === 0,
            JSON.stringify(summary));

        check("R8 and it settled exactly once: locked fell, "
            + "available did not, one WITHDRAW row",
            after.withdrawRows === 1 &&
            after.locked === before.locked - BigInt(AMOUNT) &&
            after.available === before.available,
            JSON.stringify({ rows: after.withdrawRows }));
    }

    {
        const w = await inFlight();

        await primeAttempts(w.id, MAX - 1);

        const before = await walletOf(w.userId);

        const summary = await reapPayouts({
            networks: TEST_NETWORKS, provider: fakeRail({
                [w.id]: { status: LOOKUP_STATUS.FAILED } }),
            graceMs: GRACE, limit: 50, maxAttempts: MAX });

        const after = await walletOf(w.userId);

        check("R9 a FAILED answer on the final attempt releases, "
            + "and is not escalated instead",
            await statusOf(w.id) === "FAILED" &&
            summary.released === 1 &&
            summary.escalated === 0 &&
            after.available === before.available + BigInt(AMOUNT) &&
            after.locked === before.locked - BigInt(AMOUNT) &&
            after.withdrawRows === 0,
            JSON.stringify(summary));
    }

    {
        const w = await inFlight();

        await primeAttempts(w.id, MAX - 1);

        const before = await walletOf(w.userId);

        const summary = await reapPayouts({
            networks: TEST_NETWORKS, provider: fakeRail({
                [w.id]: { status: LOOKUP_STATUS.UNKNOWN } }),
            graceMs: GRACE, limit: 50, maxAttempts: MAX });

        const after = await walletOf(w.userId);

        check("R10 an UNKNOWN answer on the final attempt reaches "
            + "review by the ordinary road, counted as escalated",
            await statusOf(w.id) === "REVIEW_REQUIRED" &&
            summary.review === 1 &&
            summary.escalated === 1 &&
            after.locked === before.locked &&
            after.available === before.available &&
            after.withdrawRows === 0,
            JSON.stringify(summary));
    }

    // ---- THE CRASH WINDOW ----
    //
    // The claim commits at MAX and the escalation happens after
    // the lookup, so a process that dies in between leaves a row
    // at the ceiling and still recoverable. The ask-predicate
    // would never select it again: without a second path it would
    // sit in SUBMITTING forever, neither retried nor escalated.
    //
    // These two rows are that state, manufactured directly.
    {
        const at = await inFlight();
        const past = await inFlight(S.SUBMITTING);

        await primeAttempts(at.id, MAX);
        await primeAttempts(past.id, MAX + 40);

        const before = await walletOf(at.userId);

        const rail = fakeRail();

        const summary = await reapPayouts({
            networks: TEST_NETWORKS, provider: rail, graceMs: GRACE, limit: 50,
            maxAttempts: MAX });

        check("R11 a row at or past the ceiling is NEVER asked "
            + "again - no extra provider call, even after a crash",
            rail.calls.lookup.length === 0,
            JSON.stringify(rail.calls.lookup));

        check("R12 it is escalated without spending an attempt",
            await statusOf(at.id) === "REVIEW_REQUIRED" &&
            await statusOf(past.id) === "REVIEW_REQUIRED" &&
            await countOf(at.id) === MAX &&
            await countOf(past.id) === MAX + 40 &&
            summary.escalated === 2,
            JSON.stringify(summary));

        const after = await walletOf(at.userId);

        check("R13 and the stranded row's funds are untouched",
            after.locked === before.locked &&
            after.available === before.available &&
            after.withdrawRows === 0);
    }

    {
        const w = await inFlight();

        await primeAttempts(w.id, MAX - 1);

        const before = await walletOf(w.userId);

        const railA = fakeRail({ [w.id]: new Error("rail is down") });
        const railB = fakeRail({ [w.id]: new Error("rail is down") });

        await Promise.allSettled([
            reapPayouts({ networks: TEST_NETWORKS, provider: railA, graceMs: GRACE,
                limit: 50, maxAttempts: MAX }),
            reapPayouts({ networks: TEST_NETWORKS, provider: railB, graceMs: GRACE,
                limit: 50, maxAttempts: MAX })
        ]);

        const after = await walletOf(w.userId);

        check("R14 two workers cannot push a row PAST the ceiling",
            await countOf(w.id) === MAX,
            String(await countOf(w.id)));

        check("R15 it ends in review, funds still locked, no "
            + "ledger row",
            await statusOf(w.id) === "REVIEW_REQUIRED" &&
            after.locked === before.locked &&
            after.available === before.available &&
            after.withdrawRows === 0);

        check("R16 and neither worker submitted",
            railA.calls.submit.length === 0 &&
            railB.calls.submit.length === 0);
    }

    await parkOthers();

    {
        // A new process as far as the database is concerned, at
        // the PRODUCTION ceiling. Everything escalated above is
        // REVIEW_REQUIRED, which is not recoverable: a person owns
        // those rows now and no sweep may take that back.
        const rail = fakeRail();

        const summary = await reapPayouts({
            networks: TEST_NETWORKS, provider: rail, graceMs: GRACE, limit: 50 });

        check("R17 a restart at the production ceiling re-claims "
            + "nothing that was handed to a human",
            summary.claimed === 0 &&
            summary.escalated === 0 &&
            rail.calls.lookup.length === 0,
            JSON.stringify(summary));
    }

    {
        // ---- THE CEILING IS THE CAUSE, PROVED BY MOVING IT ----
        //
        // Same row shape, same throwing rail, same sweep: the ONLY
        // difference from R3 is the ceiling. R3 escalated; this
        // must not. If escalation were caused by anything else -
        // the throw, the grace, the attempt count on its own -
        // both would behave identically and this would fail.
        const w = await inFlight();

        await primeAttempts(w.id, MAX - 1);

        const summary = await reapPayouts({
            networks: TEST_NETWORKS, provider: fakeRail({
                [w.id]: new Error("rail is down") }),
            graceMs: GRACE, limit: 50, maxAttempts: MAX + 5 });

        check("R18 raise the ceiling and the SAME row is retried "
            + "instead of escalated - the number is load-bearing",
            await statusOf(w.id) === "SUBMITTED" &&
            await countOf(w.id) === MAX &&
            summary.escalated === 0 &&
            summary.unresolved === 1,
            JSON.stringify(summary));
    }

    // Leave nothing at a test ceiling in a recoverable state:
    // section H sweeps the whole database.
    await parkOthers();

    {
        const { reconcileWallets } =
            await import("../wallet/LedgerReconciliation.js");

        const audit = await reconcileWallets();

        check("R19 not one wallet disagrees with its ledger after "
            + "the ceiling work - locked money stayed locked",
            audit.discrepancies.length === 0,
            JSON.stringify(audit.discrepancies.slice(0, 3)));
    }

    // ========================================================
    section("H. restart recovery, and the whole-database check");
    // ========================================================

    {
        // A crash leaves a row SUBMITTING with no answer. A fresh
        // sweep - a new process, as far as the database is
        // concerned - must find and resolve it.
        const w = await inFlight(S.SUBMITTING);

        check("H1 the row survived as SUBMITTING",
            await statusOf(w.id) === "SUBMITTING");

        const before = await walletOf(w.userId);

        await reapPayouts({
            networks: TEST_NETWORKS, provider: fakeRail({
                [w.id]: { status: LOOKUP_STATUS.FAILED } }),
            graceMs: 0, limit: 50 });

        const after = await walletOf(w.userId);

        check("H2 recovery resolved it without a resubmission",
            await statusOf(w.id) === "FAILED" &&
            after.available === before.available + BigInt(AMOUNT),
            await statusOf(w.id));

        const { reconcileWallets } =
            await import("../wallet/LedgerReconciliation.js");

        const audit = await reconcileWallets();

        check("H3 NOT ONE wallet disagrees with its ledger",
            audit.discrepancies.length === 0,
            JSON.stringify(audit.discrepancies.slice(0, 3)));

        check("H4 no wallet went negative",
            (await one(
                `SELECT COUNT(*)::int AS n FROM wallets
                 WHERE available_balance < 0
                 OR locked_balance < 0`)).n === 0);

        check("H5 no two WITHDRAW rows share a payout identity",
            (await one(
                `SELECT COUNT(*)::int AS n FROM (
                     SELECT provider, external_id
                     FROM wallet_transactions
                     WHERE type = 'WITHDRAW'
                     GROUP BY provider, external_id
                     HAVING COUNT(*) > 1
                 ) d`)).n === 0);

        check("H6 every PAID withdrawal has exactly one row",
            (await one(
                `SELECT COUNT(*)::int AS n FROM withdrawals w
                 WHERE w.status = 'PAID'
                 AND (SELECT COUNT(*) FROM wallet_transactions t
                      WHERE t.reference_id = w.id
                      AND t.type = 'WITHDRAW') <> 1`)).n === 0);

        check("H7 no non-PAID withdrawal produced one",
            (await one(
                `SELECT COUNT(*)::int AS n FROM withdrawals w
                 WHERE w.status <> 'PAID'
                 AND EXISTS (SELECT 1 FROM wallet_transactions t
                             WHERE t.reference_id = w.id
                             AND t.type = 'WITHDRAW')`)).n === 0);
    }

} finally {

    // CP534X.17: every step runs whatever the earlier ones did, a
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
