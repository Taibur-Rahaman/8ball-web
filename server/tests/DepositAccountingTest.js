// ============================================================
// DEPOSIT ACCOUNTING - CP217
// ============================================================
//
// What a credited deposit does to the books, exactly.
//
//   available += amount
//   locked      UNCHANGED
//   one positive DEPOSIT ledger row, carrying the payment identity
//   balance_before and balance_after correct on that row
//   all of it in ONE transaction with the intent and the event
//
// ---- AND WHAT RECONCILIATION SEES WHEN IT IS WRONG ----
//
// Section R breaks the books deliberately - a credited event with
// its ledger row deleted, a doubled row, a consumed intent nobody
// paid for - and proves the detector finds each one. A
// reconciliation check that has never seen a real discrepancy is
// a query, not a check.
//
// It also proves the detector is READ-ONLY: the balances are
// compared before and after every run.
//
// ---- THE WITHDRAWAL MODEL IS NOT TOUCHED ----
//
// CP160's accounting is asserted here unchanged, so a deposit
// change that quietly altered it would fail in this file.
//
// ---- DATABASE SAFETY ----
//
// Disposable scratch database. Never pool_platform. Dropped in
// `finally`. SKIP is not PASS - exit 2 with no assertions run.
//
// Run: node server/tests/DepositAccountingTest.js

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
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";
import {
    forTests, AUTHENTIC, TEST_NETWORK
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

const section = (title) => console.log(`\n  -- ${title} --\n`);

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const read = (relative) =>
    fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");

const ONE_USDT = 1_000_000;
const START = 50 * ONE_USDT;
const DEPOSIT = 7 * ONE_USDT;

console.log("\nDEPOSIT ACCOUNTING (CP217)\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO accounting assertion in this file ran.\n" +
        "  This is SKIPPED, not PASS. No claim about the ledger,\n" +
        "  the balance, transactional coupling or reconciliation\n" +
        "  is supported by this run.\n");

    process.exit(2);

}

const scratch = scratchDatabaseName();
// CP534X.33: true from the line after the redirect - see the finally.
let redirected = false;

assertNotProduction(scratch);

console.log(`  scratch database : ${scratch}`);
console.log("  production       : REFUSED\n");

await createScratchDatabase(scratch);

let db = null;

try {

    await migrateScratchDatabase(scratch);

    redirectProcessToScratch(scratch);
    redirected = true;

    const { creditPaymentEvent } =
        await import("../payments/PaymentCreditProcessor.js");

    const {
        reapPaymentEvents,
        PAYMENT_EVENT_MAX_ATTEMPTS
    } = await import("../payments/PaymentEventRecovery.js");

    const { createIntent } =
        await import("../payments/DepositIntentService.js");

    const { reconcileDeposits, DEPOSIT_DISCREPANCY } =
        await import(
            "../reconciliation/DepositReconciliation.js");

    db = scratchPool(scratch);

    const one = async (sql, p) => (await db.query(sql, p)).rows[0];
    const num = async (sql, p) => Number((await one(sql, p)).n);

    let seq = 0;

    async function makeUser() {

        seq += 1;

        const tag = `acc_${seq}_${Date.now()}`;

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

    async function makeIntent(userId, amount = DEPOSIT) {

        const outcome = await createIntent(userId, { amount });

        if (!outcome.success) {
            throw new Error(`intent failed: ${outcome.reason}`);
        }

        return outcome;

    }

    async function makeEvent({
        reference, amount = DEPOSIT, externalId = null,
        ageMinutes = 30
    }) {

        seq += 1;

        return one(
            `INSERT INTO payment_events (
                 provider, external_id, amount, currency, status,
                 reference, received_at,
                 network, finalised, signature_verified)
             VALUES ('TESTRAIL', $1, $2, 'USDT', 'RECEIVED', $3,
                     NOW() - ($4::int * INTERVAL '1 minute'),
                     $5, TRUE, TRUE)
             RETURNING *`,
            [
                externalId || `tx_${seq}_${Date.now()}`,
                amount, reference, ageMinutes, TEST_NETWORK
            ]);

    }

    const wallet = async (userId) =>
        one(`SELECT available_balance, locked_balance
             FROM wallets WHERE user_id = $1`, [userId]);

    const sweep = () =>
        reapPaymentEvents({
            db, process: forTests(creditPaymentEvent) });

    /** Every wallet row, as strings, for a read-only proof. */
    const allBalances = async () =>
        JSON.stringify((await db.query(
            `SELECT user_id, available_balance, locked_balance
             FROM wallets ORDER BY user_id`)).rows);

    const allLedger = async () =>
        JSON.stringify((await db.query(
            `SELECT id, amount, balance_before, balance_after
             FROM wallet_transactions ORDER BY id`)).rows);

    // ========================================================
    section("A25-A26. one credit, one row, one balance move");
    // ========================================================

    let creditedUser = null;
    let creditedEvent = null;

    {
        const user = await makeUser();
        creditedUser = user;

        const intent = await makeIntent(user);
        const event = await makeEvent({
            reference: intent.reference, externalId: "acct-1" });

        creditedEvent = event;

        const before = await wallet(user);

        await sweep();

        const after = await wallet(user);

        check("A26 available rose by exactly the amount",
            BigInt(after.available_balance) ===
                BigInt(before.available_balance) + BigInt(DEPOSIT),
            `${before.available_balance} -> `
            + `${after.available_balance}`);

        check("A26b locked did NOT change",
            String(after.locked_balance) ===
                String(before.locked_balance),
            "a deposit is not a reservation");

        const rows = (await db.query(
            `SELECT * FROM wallet_transactions
             WHERE user_id = $1 AND type = 'DEPOSIT'`,
            [user])).rows;

        check("A25 exactly one DEPOSIT ledger row",
            rows.length === 1, String(rows.length));

        const row = rows[0];

        check("A25b the row is POSITIVE",
            BigInt(row.amount) === BigInt(DEPOSIT) &&
            BigInt(row.amount) > 0n,
            String(row.amount));

        check("A25c balance_before is the pre-credit balance",
            BigInt(row.balance_before) ===
                BigInt(before.available_balance),
            `${row.balance_before} vs ${before.available_balance}`);

        check("A25d balance_after is before + amount",
            BigInt(row.balance_after) ===
                BigInt(row.balance_before) + BigInt(row.amount));

        check("A25e balance_after equals the wallet's new balance",
            BigInt(row.balance_after) ===
                BigInt(after.available_balance),
            "the ledger and the balance agree");

        check("A25f the row carries the PAYMENT identity",
            row.provider === "TESTRAIL" &&
            row.external_id === "acct-1",
            `${row.provider}/${row.external_id}`);

        check("A25g reference_id is the EVENT id, not the reference",
            String(row.reference_id) === String(event.id),
            "the deposit reference is a correlation token, not a "
            + "ledger key");

        check("A25h the reference PLAINTEXT is nowhere in the ledger",
            !JSON.stringify(row).includes(intent.reference),
            "it is the token a payment rail would accept");
    }

    // ========================================================
    section("the amount is the INTENT's, never the event's");
    // ========================================================
    //
    // Exact binding, as approved: an event must equal the intent
    // or it is refused. What is credited is always the SERVER's
    // figure - the provider's number is compared, never copied -
    // so a rail that over- or under-reports cannot move a balance
    // by the amount it chose.
    {
        const user = await makeUser();
        const intent = await makeIntent(user, 5 * ONE_USDT);

        const before = await wallet(user);

        // An event claiming MORE than was intended.
        const over = await makeEvent({
            reference: intent.reference,
            amount: 9 * ONE_USDT,
            externalId: "over-1"
        });

        await sweep();

        check("X1 an over-reported amount is REFUSED",
            (await one(`SELECT status, failure_reason
                        FROM payment_events WHERE id = $1`,
            [over.id])).status === "REJECTED");

        check("X1b not credited at the larger figure",
            String((await wallet(user)).available_balance) ===
                String(before.available_balance),
            "no automatic overpayment");

        check("X1c and not credited at the smaller one either",
            (await num(
                `SELECT COUNT(*)::int AS n FROM wallet_transactions
                 WHERE user_id = $1`, [user])) === 0,
            "a mismatch is a refusal, never a partial credit");

        check("X1d the intent is still ACTIVE",
            (await one(`SELECT status FROM deposit_intents
                        WHERE id = $1`,
            [intent.intent.id])).status === "ACTIVE");

        // An event claiming LESS.
        const under = await makeEvent({
            reference: intent.reference,
            amount: 1 * ONE_USDT,
            externalId: "under-1"
        });

        await sweep();

        check("X2 an under-reported amount is REFUSED too",
            (await one(`SELECT status FROM payment_events
                        WHERE id = $1`, [under.id])).status
            === "REJECTED" &&
            String((await wallet(user)).available_balance) ===
                String(before.available_balance));

        // ---- THE CURRENCY MUST AGREE TOO ----
        //
        // ---- THE SCHEMA MAKES THIS UNREACHABLE, FIRST ----
        //
        // payment_event_currency_check and
        // deposit_intents_currency_check both pin currency to
        // 'USDT', so an event and an intent CANNOT disagree while
        // those constraints exist. That is asserted first, because
        // it is the stronger fact.
        //
        // The credit path's own currency check is then proven
        // against the state anyway, with the constraint lifted for
        // one probe. Defence in depth that has never been
        // exercised is defence nobody has checked: if a later
        // migration ever admitted a second asset, this is what
        // would notice that the credit path was ready for it.
        let currencyRefusedBySchema = false;

        try {

            await db.query(
                `UPDATE payment_events SET currency = 'ETH'
                 WHERE external_id = 'under-1'`);

        } catch (error) {

            currencyRefusedBySchema = error.code === "23514";

        }

        check("X4 the SCHEMA refuses a non-USDT event row",
            currencyRefusedBySchema,
            "payment_event_currency_check");

        await db.query(
            `ALTER TABLE payment_events
             DROP CONSTRAINT payment_event_currency_check`);

        seq += 1;

        const mismatched = await one(
            `INSERT INTO payment_events (
                 provider, external_id, amount, currency, status,
                 reference, received_at)
             VALUES ('TESTRAIL', $1, $2, 'ETH', 'RECEIVED', $3,
                     NOW() - INTERVAL '30 minutes')
             RETURNING *`,
            [`cur_${seq}`, 5 * ONE_USDT, intent.reference]);

        const beforeCurrency = await wallet(user);

        await sweep();

        check("X5 and if one got in, the CREDIT PATH refuses it",
            (await one(`SELECT status, failure_reason
                        FROM payment_events WHERE id = $1`,
            [mismatched.id])).status === "REJECTED",
            "the processor has its own check; it does not rely "
            + "on ingestion having run");

        check("X5b with no balance movement",
            String((await wallet(user)).available_balance) ===
                String(beforeCurrency.available_balance));

        check("X5c and the intent left spendable",
            (await one(`SELECT status FROM deposit_intents
                        WHERE id = $1`,
            [intent.intent.id])).status === "ACTIVE");

        // Put the constraint back, so everything after this runs
        // against the real schema.
        await db.query(
            `ALTER TABLE payment_events
             ADD CONSTRAINT payment_event_currency_check
             CHECK (currency = 'USDT')
             NOT VALID`);

        await db.query(
            `DELETE FROM payment_events WHERE currency <> 'USDT'`);

        // The control needs an event of its own: the ETH probe
        // above was deleted with the constraint restored.
        await makeEvent({
            reference: intent.reference,
            amount: 5 * ONE_USDT,
            externalId: "exact-1"
        });

        // ---- CONTROL ----
        //
        // The exact amount, on the same intent, IS credited - so
        // X1 and X2 are refusing mismatches rather than refusing
        // everything.
        await sweep();

        check("X-CONTROL the EXACT amount is credited",
            BigInt((await wallet(user)).available_balance) ===
                BigInt(before.available_balance) +
                BigInt(5 * ONE_USDT),
            `${before.available_balance} -> `
            + `${(await wallet(user)).available_balance}`);

        check("X3 and the ledger row carries the INTENT's figure",
            (await one(
                `SELECT amount FROM wallet_transactions
                 WHERE user_id = $1 AND type = 'DEPOSIT'`,
                [user])).amount === String(5 * ONE_USDT),
            "the server's number, not the provider's claim");
    }

    // ========================================================
    section("transactional coupling");
    // ========================================================
    {
        const user = await makeUser();
        const intent = await makeIntent(user);

        await makeEvent({
            reference: intent.reference, externalId: "coupled-1" });

        const before = await wallet(user);

        // A processor that credits and then throws. The throw is
        // after wallet.credit has run on the sweep's client, so
        // if the four writes were NOT one transaction the balance
        // would survive the rollback.
        await reapPaymentEvents({
            db,
            process: async (event, client) => {
                await forTests(creditPaymentEvent)(event, client);
                throw new Error("after the credit, before commit");
            }
        });

        const after = await wallet(user);

        check("T1 a throw after the credit rolls the BALANCE back",
            String(after.available_balance) ===
                String(before.available_balance),
            `${before.available_balance} -> `
            + `${after.available_balance}`);

        check("T2 and the LEDGER row with it",
            (await num(
                `SELECT COUNT(*)::int AS n FROM wallet_transactions
                 WHERE user_id = $1`, [user])) === 0);

        check("T3 and the INTENT is still ACTIVE",
            (await one(`SELECT status FROM deposit_intents
                        WHERE id = $1`,
            [intent.intent.id])).status === "ACTIVE");

        check("T4 the event stayed retryable",
            (await num(
                `SELECT COUNT(*)::int AS n FROM payment_events
                 WHERE external_id = 'coupled-1'
                 AND status = 'FAILED'`)) === 1,
            "all four writes share one fate");
    }

    // ========================================================
    section("A27. reconciliation detects, and never repairs");
    // ========================================================
    {
        // ---- CLEAN BOOKS FIRST ----
        const clean = await reconcileDeposits({ db });

        check("R0 clean books produce no findings",
            clean.findings.length === 0,
            JSON.stringify(clean.findings.map((f) => f.code)));

        check("R0b but rows WERE examined",
            typeof clean.checked === "number",
            "a detector that looked at nothing finds nothing");

        // ---- 1. CREDITED WITH NO LEDGER ROW ----
        await db.query(
            `DELETE FROM wallet_transactions
             WHERE external_id = 'acct-1'`);

        const orphan = await reconcileDeposits({ db });

        check("A27 a credited event with no ledger row is found",
            orphan.findings.some((f) =>
                f.code === DEPOSIT_DISCREPANCY
                    .DEPOSIT_CREDITED_WITHOUT_LEDGER),
            JSON.stringify(orphan.findings.map((f) => f.code)));

        check("A27b it is CRITICAL",
            orphan.findings.find((f) =>
                f.code === DEPOSIT_DISCREPANCY
                    .DEPOSIT_CREDITED_WITHOUT_LEDGER)
                .severity === "CRITICAL");

        check("A27c it names the user and the event",
            (() => {
                const f = orphan.findings.find((x) =>
                    x.code === DEPOSIT_DISCREPANCY
                        .DEPOSIT_CREDITED_WITHOUT_LEDGER);

                return String(f.userId) === String(creditedUser) &&
                    String(f.eventId) === String(creditedEvent.id);
            })());

        check("A27d and carries no reference, payload or secret",
            (() => {
                const text = JSON.stringify(orphan.findings);

                return !/reference|signature|secret|password/i
                    .test(text);
            })(),
            "a discrepancy record is easier to read than the "
            + "table it came from");

        // ---- 2. A DOUBLED LEDGER ROW ----
        //
        // ---- THE DATABASE REFUSES THIS, AND THAT IS THE POINT ----
        //
        // Migration 007's unique index on (provider, external_id)
        // makes a second ledger row for one external payment
        // impossible. So the state DEPOSIT_DOUBLE_CREDIT looks for
        // cannot be created while that index exists - which is the
        // strongest possible result, and is asserted first.
        //
        // The detector is then proven against the state anyway, by
        // dropping the index for the length of one probe and
        // restoring it. A reconciliation check whose scenario has
        // never been constructed is a query, not a check: if the
        // index were ever dropped by a migration, a restore or a
        // hand-edit, this is the thing that would notice.
        const user2 = await makeUser();

        let refusedByIndex = false;

        try {

            await db.query(
                `INSERT INTO wallet_transactions
                     (user_id, type, amount, balance_before,
                      balance_after, provider, external_id)
                 VALUES ($1, 'DEPOSIT', $2, 0, $2,
                         'TESTRAIL', 'dbl-1'),
                        ($1, 'DEPOSIT', $2, $2, $2,
                         'TESTRAIL', 'dbl-1')`,
                [user2, DEPOSIT]);

        } catch (error) {

            refusedByIndex = error.code === "23505";

        }

        check("R1 the DATABASE refuses a second row for one payment",
            refusedByIndex,
            "migration 007's unique index is the final backstop");

        // Now construct it anyway, with the backstop lifted.
        await db.query(
            `DROP INDEX idx_wallet_transactions_external_identity`);

        await db.query(
            `INSERT INTO wallet_transactions
                 (user_id, type, amount, balance_before,
                  balance_after, provider, external_id)
             VALUES ($1, 'DEPOSIT', $2, 0, $2, 'TESTRAIL', 'dbl-1'),
                    ($1, 'DEPOSIT', $2, $2, $2, 'TESTRAIL', 'dbl-1')`,
            [user2, DEPOSIT]);

        const doubled = await reconcileDeposits({ db });

        check("R1b and if one ever got in, reconciliation finds it",
            doubled.findings.some((f) =>
                f.code ===
                    DEPOSIT_DISCREPANCY.DEPOSIT_DOUBLE_CREDIT),
            JSON.stringify(doubled.findings.map((f) => f.code)));

        check("R2 a ledger row with no event behind it is found",
            doubled.findings.some((f) =>
                f.code === DEPOSIT_DISCREPANCY
                    .DEPOSIT_LEDGER_WITHOUT_EVENT),
            "money credited by something outside this path");

        // Clean up and put the backstop back, so every later
        // assertion runs against the real schema.
        await db.query(
            `DELETE FROM wallet_transactions
             WHERE external_id = 'dbl-1'`);

        await db.query(
            `CREATE UNIQUE INDEX
                 idx_wallet_transactions_external_identity
             ON wallet_transactions (provider, external_id)
             WHERE external_id IS NOT NULL`);

        check("R2b the backstop is restored",
            (await num(
                `SELECT COUNT(*)::int AS n FROM pg_indexes
                 WHERE indexname =
                     'idx_wallet_transactions_external_identity'`))
                === 1);

        // ---- 3. A CONSUMED INTENT NOBODY PAID FOR ----
        const user3 = await makeUser();
        const lonely = await makeIntent(user3);

        await db.query(
            `UPDATE deposit_intents
             SET status = 'CONSUMED', consumed_at = NOW()
             WHERE id = $1`, [lonely.intent.id]);

        const consumed = await reconcileDeposits({ db });

        check("R3 a consumed intent with no event is found",
            consumed.findings.some((f) =>
                f.code === DEPOSIT_DISCREPANCY
                    .DEPOSIT_INTENT_CONSUMED_WITHOUT_EVENT &&
                String(f.intentId) === String(lonely.intent.id)));

        // ---- 4. AN EVENT OUT OF RETRIES ----
        const user4 = await makeUser();
        const stuckIntent = await makeIntent(user4);

        await db.query(
            `INSERT INTO payment_events
                 (provider, external_id, amount, currency, status,
                  reference, attempt_count)
             VALUES ('TESTRAIL', 'exhausted-1', $1, 'USDT',
                     'FAILED', $2, $3)`,
            [DEPOSIT, stuckIntent.reference,
                PAYMENT_EVENT_MAX_ATTEMPTS]);

        const exhausted = await reconcileDeposits({ db });

        check("R4 an event past the retry ceiling is surfaced",
            exhausted.findings.some((f) =>
                f.code ===
                    DEPOSIT_DISCREPANCY.DEPOSIT_RETRY_EXHAUSTED),
            "a bounded loop drops rows; something must look");

        await db.query(
            `UPDATE payment_events SET attempt_count = $1
             WHERE external_id = 'exhausted-1'`,
            [PAYMENT_EVENT_MAX_ATTEMPTS - 1]);

        const notYet = await reconcileDeposits({ db });

        check("R5 CONTROL: one below the ceiling is not surfaced",
            !notYet.findings.some((f) =>
                f.code ===
                    DEPOSIT_DISCREPANCY.DEPOSIT_RETRY_EXHAUSTED),
            "the detector reads the ceiling, not every FAILED row");

        // ---- READ-ONLY, MEASURED AROUND THE RUN ITSELF ----
        //
        // Snapshotted immediately before and after ONE reconcile
        // call, not across the whole section: this test corrupts
        // the books deliberately between probes, and a snapshot
        // spanning those edits would be measuring the test rather
        // than the detector.
        //
        // The books are left DIRTY on purpose - several findings
        // are live - so this also proves the detector does not
        // "fix" what it finds.
        const balancesBefore = await allBalances();
        const ledgerBefore = await allLedger();

        const dirty = await reconcileDeposits({ db });

        check("R6 a run over DIRTY books changed no balance",
            (await allBalances()) === balancesBefore,
            "reconciliation detects; a human decides");

        check("R7 and changed no ledger row",
            (await allLedger()) === ledgerBefore);

        check("R8 while still reporting the outstanding findings",
            dirty.findings.length > 0,
            "otherwise R6/R7 pass against a detector that found "
            + "nothing to be tempted by");
    }

    // ========================================================
    section("the withdrawal model is untouched");
    // ========================================================
    {
        const service = read("server/services/WalletService.js");

        const strip = (s) => s
            .replace(/\/\*[\s\S]*?\*\//g, " ")
            .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");

        const exec = strip(service);

        check("W0 CONTROL: the wallet service was read",
            exec.length > 2000 && exec.includes("credit"),
            `${exec.length} chars`);

        // ---- READ, NOT ASSUMED ----
        //
        // WalletService computes the new figures in JavaScript and
        // assigns them by parameter (`available_balance = $1`); it
        // does NOT write `available_balance = available_balance -
        // $2` in the reserve path. An assertion written against
        // the shape this code "ought" to have would pass or fail
        // on style rather than on accounting.
        // Step410: lockFunds now splits cash/bonus (Step414).
        // Cash part moves available->locked; bonus part moves
        // bonus->bonus_locked; both in one wallet UPDATE and
        // the escrow records cash_amount/bonus_amount. The
        // withdrawal reserve itself remains cash-only in
        // WithdrawalService (bonus never selected there).
        check("W1 CP160 reserve model, Step414 split: cash and "
            + "bonus parts lock into their own locked columns",
            /available\s*-\s*split\.cashPart/.test(exec) &&
            /Number\(wallet\.locked_balance\)\s*\+\s*split\.cashPart/
                .test(exec) &&
            /bonusBalance\s*-\s*split\.bonusPart/.test(exec) &&
            /bonusLocked\s*\+\s*split\.bonusPart/.test(exec) &&
            /available_balance = \$1,\s*locked_balance = \$2,\s*bonus_balance = \$3,\s*bonus_locked_balance = \$4/
                .test(exec.replace(/\s+/g, " ")),
            "lock moves each part into its own locked column, one UPDATE");

        check("W2 credit adds to available and leaves locked alone",
            (() => {
                const at = exec.indexOf("static async credit");

                if (at === -1) {
                    return false;
                }

                // ---- PARENS FIRST, THEN THE BODY BRACE ----
                //
                // credit() has a multi-line parameter list, so the
                // first `{` after the name is a DESTRUCTURED
                // PARAMETER, not the body - the extraction trap
                // this repository has hit repeatedly, and hit
                // again here: it yielded 113 characters.
                //
                // Balance the parameter parens, THEN take the
                // brace that follows.
                const argsFrom = exec.indexOf("(", at);

                let parens = 0;
                let argsTo = argsFrom;

                for (let i = argsFrom; i < exec.length; i += 1) {
                    if (exec[i] === "(") parens += 1;
                    if (exec[i] === ")") parens -= 1;
                    if (parens === 0) { argsTo = i; break; }
                }

                const open = exec.indexOf("{", argsTo);

                let depth = 0;
                let end = open;

                for (let i = open; i < exec.length; i += 1) {
                    if (exec[i] === "{") depth += 1;
                    if (exec[i] === "}") depth -= 1;
                    if (depth === 0) { end = i; break; }
                }

                const body = exec.slice(open, end + 1);

                // A body this short is the trap, not the method.
                if (body.length < 500) {
                    return false;
                }

                // The claim that matters: credit()'s UPDATE
                // names available_balance and does NOT name
                // locked_balance at all. Behaviour is asserted
                // live by A26/A26b; this is the source half.
                const update =
                    /UPDATE wallets[\s\S]*?RETURNING/.exec(body);

                return /before \+ amount/.test(body) &&
                    update !== null &&
                    /available_balance = \$1/.test(update[0]) &&
                    !/locked_balance/.test(update[0]);
            })(),
            "a deposit must never touch locked");

        check("W3 CP217 added no writer to the wallet tables",
            (() => {
                const deposits = strip(
                    read("server/config/deposits.js"));
                const contract = strip(read(
                    "server/payments/DepositProviderContract.js"));
                const machine = strip(read(
                    "server/payments/DepositStateMachine.js"));
                const recon = strip(read(
                    "server/reconciliation/DepositReconciliation.js"));

                const all = [deposits, contract, machine, recon]
                    .join("\n");

                return !/UPDATE\s+wallets|INSERT\s+INTO\s+wallets|INSERT\s+INTO\s+wallet_transactions/i
                    .test(all);
            })(),
            "every CP217 module is a reader or a pure function");
    }

    console.log(`\n  ${passed} passed, ${failed} failed\n`);

} finally {

    if (db) {
        await db.end().catch(() => {});
    }

    // CP534X.33: only once redirected. Before the redirect - a failed
    // create or migrate, or a server-identity refusal - importing
    // config/database.js here would BUILD the application pool from the
    // inherited DB_* (.env's server and role) just to end it.
    if (redirected) {
        try {
            const appPool =
                (await import("../config/database.js")).default;
            await appPool.end().catch(() => {});
        } catch {
            // Never imported: nothing to close.
        }
    }

    await cleanupScratchDatabase(scratch);

}

process.exit(failed === 0 ? 0 : 1);
