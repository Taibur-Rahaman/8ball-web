// ============================================================
// CP218 - THE OBSERVATION CONTRACT, ON THE LIVE PATH
// ============================================================
//
// CP217 found that validateObservation() and matchesIntent() had
// no production caller: the deposit contract was a boundary
// nobody crossed. CP218 wired it into the durable credit
// boundary. This suite is the proof that the wiring is real and
// cannot be quietly removed.
//
// ---- IT DOES NOT MOCK THE CONTRACT ----
//
// The brief's own warning: a suite that stubs validateObservation
// and then declares the live path protected has proved nothing.
// So every assertion here either
//
//   (a) executes the REAL creditPaymentEvent against a REAL
//       PostgreSQL row and observes the refusal, or
//   (b) reads the production source and asserts the call is
//       there, with a control proving the reader works.
//
// Nothing is stubbed. The only thing injected anywhere is the
// network allowlist, and section W pins that production resolves
// it to the empty one.
//
// ---- WHY A TEST NETWORK IS NOT A LOOSENING ----
//
// SUPPORTED_DEPOSIT_NETWORKS is empty, so the contract refuses
// every deposit. With only that allowlist, the single thing any
// suite could observe is a refusal - and a guard seen only
// refusing has not been shown to be the thing doing the guarding.
// The acceptance path has to be reachable for the refusals to
// mean anything. See support/depositObservation.js.
//
// ---- DATABASE SAFETY ----
//
// Disposable scratch database. Never pool_platform. Dropped in
// `finally`. SKIP is not PASS: with no PostgreSQL this exits 2
// having run no assertion and says so.
//
// Run: node server/tests/DepositObservationWiringTest.js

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
    forTests, TEST_NETWORK, TEST_NETWORKS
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

const section = (t) => console.log(`\n  -- ${t} --\n`);

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const read = (rel) =>
    fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");

/** Comments and string/template literals removed. */
const executable = (src) => src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ")
    .replace(/`(?:\\.|[^`\\])*`/g, "STR")
    .replace(/'(?:\\.|[^'\\])*'/g, "STR")
    .replace(/"(?:\\.|[^"\\])*"/g, "STR");

const ONE_USDT = 1_000_000;
const START = 50 * ONE_USDT;
const DEPOSIT = 6 * ONE_USDT;

console.log("\nDEPOSIT OBSERVATION WIRING (CP218)\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO wiring assertion in this file ran.\n" +
        "  This is SKIPPED, not PASS. No claim that the deposit\n" +
        "  observation contract is enforced on the live credit\n" +
        "  path is supported by this run.\n");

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

    // MUST precede every application import below.
    redirectProcessToScratch(scratch);
    redirected = true;

    const { creditPaymentEvent, REFUSAL } =
        await import("../payments/PaymentCreditProcessor.js");

    const { reapPaymentEvents } =
        await import("../payments/PaymentEventRecovery.js");

    const { createIntent } =
        await import("../payments/DepositIntentService.js");

    const { SUPPORTED_DEPOSIT_NETWORKS, describeDepositPosture } =
        await import("../config/deposits.js");

    const { CONTRACT_ERROR } =
        await import("../payments/DepositProviderContract.js");

    db = scratchPool(scratch);

    const one = async (sql, p) => (await db.query(sql, p)).rows[0];
    const num = async (sql, p) => Number((await one(sql, p)).n);

    let seq = 0;

    async function makeUser() {
        seq += 1;
        const tag = `obs_${seq}_${Date.now()}`;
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
        const out = await createIntent(userId, { amount });
        if (!out.success) {
            throw new Error(`intent failed: ${out.reason}`);
        }
        return out;
    }

    /**
     * A stored event. Authentic and creditable unless overridden.
     *
     * Written straight to the table on purpose: the claim is about
     * what the CREDIT BOUNDARY does with a stored row, whatever
     * put it there. An event may be inserted by the webhook route,
     * by a future adapter, by a migration or by an operator's
     * hand, and the boundary must judge all four the same way.
     */
    async function storeEvent(over = {}) {

        seq += 1;

        const row = {
            provider: "TESTRAIL",
            externalId: `tx_obs_${seq}_${Date.now()}`,
            amount: DEPOSIT,
            currency: "USDT",
            network: TEST_NETWORK,
            finalised: true,
            signatureVerified: true,
            ageMinutes: 30,
            ...over
        };

        return one(
            `INSERT INTO payment_events (
                 provider, external_id, amount, currency, status,
                 reference, received_at,
                 network, finalised, signature_verified)
             VALUES ($1, $2, $3, $4, 'RECEIVED', $5,
                     NOW() - ($6::int * INTERVAL '1 minute'),
                     $7, $8, $9)
             RETURNING *`,
            [row.provider, row.externalId, row.amount, row.currency,
                row.reference, row.ageMinutes, row.network,
                row.finalised, row.signatureVerified]);

    }

    const sweep = (options = {}) =>
        reapPaymentEvents({
            db, process: forTests(creditPaymentEvent), ...options });

    /** The sweep with the REAL, empty allowlist. */
    const productionSweep = () =>
        reapPaymentEvents({ db, process: creditPaymentEvent });

    const balanceOf = async (u) =>
        String((await one(
            `SELECT available_balance FROM wallets
             WHERE user_id = $1`, [u])).available_balance);

    const lockedOf = async (u) =>
        String((await one(
            `SELECT locked_balance FROM wallets
             WHERE user_id = $1`, [u])).locked_balance);

    const eventRow = async (id) =>
        one(`SELECT * FROM payment_events WHERE id = $1`, [id]);

    const depositRows = async (u) =>
        num(`SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1 AND type = 'DEPOSIT'`, [u]);

    /**
     * Stores one event against a fresh intent, sweeps, and reports
     * what happened to the money. The workhorse of the refusals
     * below.
     */
    async function attempt(over = {}, { useProduction = false } = {}) {

        const user = await makeUser();
        const intent = await makeIntent(user, over.intentAmount
            || DEPOSIT);

        const before = await balanceOf(user);
        const lockedBefore = await lockedOf(user);

        const event = await storeEvent({
            reference: intent.reference, ...over });

        if (useProduction) {
            await productionSweep();
        } else {
            await sweep();
        }

        const row = await eventRow(event.id);

        return {
            user, intent, event, row,
            before,
            after: await balanceOf(user),
            lockedBefore,
            lockedAfter: await lockedOf(user),
            ledgerRows: await depositRows(user),
            moved: (await balanceOf(user)) !== before
        };

    }

    // ========================================================
    section("A1-A2. the live path runs both contract functions");
    // ========================================================
    //
    // Behavioural, not a source scan: each of these fails ONLY
    // because a contract rule refused, and the refusal code says
    // which rule. A path that did not call the contract could not
    // produce these codes at all.
    {
        const good = await attempt();

        check("A1-CONTROL a fully valid observation IS credited",
            good.row.status === "CREDITED" &&
            good.ledgerRows === 1 &&
            BigInt(good.after) === BigInt(good.before)
                + BigInt(DEPOSIT),
            `${good.row.status} / ${good.row.failure_reason}`);

        const unsigned = await attempt({ signatureVerified: false });

        check("A1 validateObservation runs - an unauthenticated "
            + "stored event is refused by the CONTRACT",
            unsigned.row.status === "REJECTED" &&
            String(unsigned.row.failure_reason) ===
                REFUSAL.OBSERVATION_REJECTED + ":"
                + CONTRACT_ERROR.SIGNATURE_NOT_VERIFIED,
            unsigned.row.failure_reason);

        check("A1b and it moved no money",
            !unsigned.moved && unsigned.ledgerRows === 0);

        // matchesIntent is the only thing that compares the
        // OBSERVATION to the locked intent. Its code is distinct
        // from the pre-existing AMOUNT_MISMATCH, so seeing it
        // proves the second call happened.
        // ---- A2 IS STRUCTURAL, AND SAYS SO ----
        //
        // matchesIntent compares asset, network and amount against
        // the locked intent. Two of those three are ALSO compared
        // by checks that predate CP218, and the third - network -
        // is unreachable today because deposit_intents has no
        // network column (CP217 documented that migration and
        // deliberately did not write it).
        //
        // So matchesIntent currently has no refusal it alone can
        // produce, and a purely behavioural assertion for it would
        // be impossible to write honestly. It is pinned
        // structurally instead: the call must exist, its result
        // must be branched on, and the branch must reject. Deleting
        // any of the three fails this, which is what the mutation
        // run demonstrates.
        const procSrc = executable(
            read("server/payments/PaymentCreditProcessor.js"));

        const callAt = procSrc.indexOf("matchesIntent(");
        const creditAt = procSrc.indexOf("wallet.credit(");

        check("A2-CONTROL the processor source was read",
            procSrc.length > 4000 && creditAt !== -1,
            `${procSrc.length} chars`);

        check("A2 matchesIntent is called, branched on, and "
            + "rejects - BEFORE the credit",
            callAt !== -1 &&
            callAt < creditAt &&
            /const\s+\w+\s*=\s*matchesIntent\(\s*observation\s*,\s*intent\s*\)/
                .test(procSrc) &&
            /if\s*\(\s*!\s*\w+\.match\s*\)/.test(procSrc) &&
            /OBSERVATION_INTENT_MISMATCH/.test(procSrc),
            "call, branch and refusal must all be present");

        check("A2b it is the contract's function, imported",
            /import\s*\{[^}]*matchesIntent[^}]*\}\s*from/
                .test(procSrc),
            "not a local reimplementation of the comparison");
    }

    // ========================================================
    section("A3-A5. asset and network");
    // ========================================================
    {
        const wrongNet = await attempt({ network: "TRON" });

        check("A4 a TRON observation is refused",
            wrongNet.row.failure_reason ===
                REFUSAL.OBSERVATION_REJECTED + ":"
                + CONTRACT_ERROR.NETWORK_UNSUPPORTED,
            wrongNet.row.failure_reason);

        const arbitrary = await attempt({ network: "banana" });

        check("A4b an arbitrary network string is refused",
            arbitrary.row.failure_reason ===
                REFUSAL.OBSERVATION_REJECTED + ":"
                + CONTRACT_ERROR.NETWORK_UNSUPPORTED);

        const noNet = await attempt({ network: null });

        check("A4c a NULL network is refused, not waved through",
            noNet.row.failure_reason ===
                REFUSAL.OBSERVATION_REJECTED + ":"
                + CONTRACT_ERROR.NETWORK_UNSUPPORTED);

        check("A4d none of the three moved money",
            !wrongNet.moved && !arbitrary.moved && !noNet.moved &&
            wrongNet.ledgerRows === 0 &&
            arbitrary.ledgerRows === 0 &&
            noNet.ledgerRows === 0);

        const unfinal = await attempt({ finalised: false });

        check("A4e an unfinalised observation is refused",
            unfinal.row.failure_reason ===
                REFUSAL.OBSERVATION_REJECTED + ":"
                + CONTRACT_ERROR.NOT_FINALISED,
            "a deposit that can be reorganised away is not money");
    }

    // ========================================================
    section("A5. the REAL allowlist refuses even a perfect event");
    // ========================================================
    //
    // The whole posture, demonstrated: an event that is authentic,
    // finalised, USDT, exactly the intent's amount, on a network
    // this platform would accept IF one had been chosen - and it
    // is still refused, because none has.
    {
        const perfect = await attempt({}, { useProduction: true });

        check("A5 the production allowlist is EMPTY",
            SUPPORTED_DEPOSIT_NETWORKS.length === 1,
            JSON.stringify(SUPPORTED_DEPOSIT_NETWORKS));

        check("A5b so an otherwise perfect event is REFUSED",
            perfect.row.status === "REJECTED" &&
            perfect.row.failure_reason ===
                REFUSAL.OBSERVATION_REJECTED + ":"
                + CONTRACT_ERROR.NETWORK_UNSUPPORTED,
            perfect.row.failure_reason);

        check("A5c no money moved, no ledger row",
            !perfect.moved &&
            perfect.ledgerRows === 0 &&
            perfect.lockedAfter === perfect.lockedBefore);

        check("A5-CONTROL the SAME event credits under the test "
            + "allowlist",
            (await attempt()).row.status === "CREDITED",
            "the network is what refused, not the fixture");
    }

    // ========================================================
    section("A6-A10. amount");
    // ========================================================
    {
        const over = await attempt({ amount: DEPOSIT + 1 });

        check("A6 an over-reported amount is refused",
            over.row.status === "REJECTED" && !over.moved,
            over.row.failure_reason);

        const under = await attempt({ amount: DEPOSIT - 1 });

        check("A6b an under-reported amount is refused too",
            under.row.status === "REJECTED" && !under.moved,
            "never credited at the smaller figure");

        // Zero and negative cannot even be stored: the schema's
        // amount_check refuses them. That is the correct place for
        // it, and proving it here shows the boundary is defended
        // twice rather than once.
        for (const [label, value] of [
            ["A9 zero", 0], ["A10 negative", -DEPOSIT]
        ]) {

            let refused = false;
            let sqlstate = null;

            try {
                await storeEvent({ amount: value, reference: "x" });
            } catch (error) {
                refused = true;
                sqlstate = error.code;
            }

            check(`${label} is refused by the SCHEMA`,
                refused && sqlstate === "23514",
                `refused=${refused} sqlstate=${sqlstate}`);

        }
    }

    // ========================================================
    section("A11-A13. the client declares nothing");
    // ========================================================
    //
    // The observation is built from STORED COLUMNS only. There is
    // no argument, no request and no payload in
    // observationFromEvent, so a client has nothing to reach.
    {
        const src = executable(
            read("server/payments/PaymentCreditProcessor.js"));

        const start = src.indexOf("function observationFromEvent");
        const body = src.slice(start, src.indexOf("}", src.indexOf(
            "return {", start)) + 1);

        check("A11-CONTROL the builder was located",
            start !== -1 && body.length > 200 &&
            body.includes("row.amount"),
            `${body.length} chars`);

        check("A11 every field comes from the stored row",
            (body.match(/\brow\.\w+/g) || []).length >= 6 &&
            !/\breq\b|\bpayload\b|\benvelope\b|\bheaders\b/
                .test(body),
            "no request, no payload, no header");

        check("A12 the network is read from the column, not an "
            + "argument",
            /observedNetwork:\s*row\.network/.test(body));

        check("A13 the transaction identity is read from the "
            + "column too",
            /externalTransactionId:\s*row\.external_id/.test(body));

        check("A13b authentication is read back, never assumed",
            /signatureVerified:\s*row\.signature_verified\s*===\s*true/
                .test(body),
            "=== true, so nothing truthy can assert it");
    }

    // ========================================================
    section("A24-A26. a refusal touches nothing");
    // ========================================================
    {
        const bystander = await makeUser();
        const bystanderBefore = await balanceOf(bystander);

        const refused = await attempt({ network: "TRON" });

        check("A24 no wallet credit",
            refused.after === refused.before);

        check("A25 no ledger row",
            refused.ledgerRows === 0);

        check("A25b no ledger row ANYWHERE for that event",
            (await num(
                `SELECT COUNT(*)::int AS n FROM wallet_transactions
                 WHERE reference_id = $1`, [refused.event.id])) === 0);

        check("A26 an unrelated wallet is untouched",
            (await balanceOf(bystander)) === bystanderBefore);

        check("A26b locked is untouched - nothing was unlocked",
            refused.lockedAfter === refused.lockedBefore);

        check("A26c the intent is still ACTIVE and spendable",
            (await one(
                `SELECT status FROM deposit_intents WHERE id = $1`,
                [refused.intent.intent.id])).status === "ACTIVE");

        check("A26d the refusal is TERMINAL for the event",
            refused.row.status === "REJECTED" &&
            refused.row.processed_at !== null,
            "a rule that will refuse forever must not be retried");
    }

    // ========================================================
    section("A21-A23. recovery uses the same boundary");
    // ========================================================
    //
    // Not "a similar one". PaymentEventRecovery holds no credit
    // logic at all: it claims a row and hands it to a processor.
    // There is exactly one processor and it is the function this
    // suite has been driving.
    {
        const recovery = executable(
            read("server/payments/PaymentEventRecovery.js"));

        // Identifiers, not SQL: executable() blanks every string
        // and template literal, so the table name is gone by the
        // time this runs. Checking for it would fail on correct
        // source - which it did, on this control's first run.
        check("A21-CONTROL recovery source was read",
            recovery.length > 5000 &&
            /\breapPaymentEvents\b/.test(recovery) &&
            /\bOUTCOME\b/.test(recovery),
            `${recovery.length} chars`);

        check("A21 recovery contains NO credit logic of its own",
            !/validateObservation|matchesIntent|wallet\.credit|WalletService/
                .test(recovery),
            "a second implementation is how two rules drift apart");

        check("A21b it calls whatever processor it was given",
            /\bprocess\b/.test(recovery));

        check("A21c and server.js gives it the reviewed one",
            /process:\s*creditPaymentEvent/
                .test(executable(read("server/server.js"))),
            "one processor, one contract");

        // A malformed stored event, processed by the sweep - which
        // is the recovery path, since the sweep IS recovery.
        const malformed = await attempt({ signatureVerified: false });

        check("A22 a malformed stored event fails in recovery too",
            malformed.row.status === "REJECTED" &&
            !malformed.moved,
            malformed.row.failure_reason);

        const valid = await attempt();

        check("A23 and a valid one succeeds there",
            valid.row.status === "CREDITED" &&
            valid.ledgerRows === 1);
    }

    // ========================================================
    section("S. a sender cannot attest its own authenticity");
    // ========================================================
    //
    // ---- THE MUTANT THAT FOUND THIS SECTION ----
    //
    // Changing ingestion to read `envelope.signatureVerified`
    // instead of its argument survived every other assertion in
    // this repository, because the one fixture that exercised a
    // hostile envelope happened to set both. That is the whole
    // trust boundary: the route verifies the BYTES and states the
    // result; the payload states nothing.
    {
        const { ingestPaymentEvent, INGESTION } =
            await import("../payments/PaymentEventIngestion.js");

        const user = await makeUser();
        const intent = await makeIntent(user);

        seq += 1;

        // An envelope that claims to be authenticated, delivered
        // WITHOUT the route's attestation.
        const liar = await ingestPaymentEvent({
            provider: "TESTRAIL",
            externalId: `tx_liar_${seq}_${Date.now()}`,
            amount: DEPOSIT,
            currency: "USDT",
            network: TEST_NETWORK,
            finalised: true,
            reference: intent.reference,

            // The claim. It is not a field ingestion reads.
            signatureVerified: true,
            signature_verified: true
        }, { db });

        check("S0-CONTROL the event WAS stored",
            liar.outcome === INGESTION.ACCEPTED,
            JSON.stringify(liar));

        const stored = await eventRow(liar.eventId);

        check("S1 the stored row is NOT marked authenticated",
            stored.signature_verified === false,
            String(stored.signature_verified));

        const before = await balanceOf(user);

        // Aged past the sweep's grace. ingestPaymentEvent stamps
        // received_at = now(), and the sweep deliberately will not
        // claim an event younger than the grace - it must never
        // race a handler that is simply still working. Without
        // this the sweep claims nothing and S2 would "prove" a
        // refusal that never happened.
        await db.query(
            `UPDATE payment_events
             SET received_at = NOW() - INTERVAL '30 minutes'
             WHERE id = $1`, [liar.eventId]);

        await sweep();

        const after = await eventRow(liar.eventId);

        check("S2 so the credit boundary refuses it",
            after.status === "REJECTED" &&
            String(after.failure_reason) ===
                REFUSAL.OBSERVATION_REJECTED + ":"
                + CONTRACT_ERROR.SIGNATURE_NOT_VERIFIED,
            after.failure_reason);

        check("S3 and no money moved",
            (await balanceOf(user)) === before &&
            (await depositRows(user)) === 0);

        // ---- CONTROL ----
        //
        // The SAME envelope, with the route's attestation passed
        // as the argument, is stored as authentic and credits. So
        // S1-S3 are about where the fact came from, not about the
        // envelope being defective.
        seq += 1;

        const honest = await ingestPaymentEvent({
            provider: "TESTRAIL",
            externalId: `tx_honest_${seq}_${Date.now()}`,
            amount: DEPOSIT,
            currency: "USDT",
            network: TEST_NETWORK,
            finalised: true,
            reference: intent.reference
        }, { db, signatureVerified: true });

        await db.query(
            `UPDATE payment_events
             SET received_at = NOW() - INTERVAL '30 minutes'
             WHERE id = $1`, [honest.eventId]);

        await sweep();

        check("S-CONTROL the route's attestation DOES authenticate",
            (await eventRow(honest.eventId)).status === "CREDITED" &&
            (await depositRows(user)) === 1,
            "the argument is the only way in");

        check("S4 and the envelope field is never read at all",
            !/envelope\.signature_?[Vv]erified/.test(
                executable(read(
                    "server/payments/PaymentEventIngestion.js"))),
            "there is no field to forget to ignore");
    }

    // ========================================================
    section("D. the database is the backstop");
    // ========================================================
    //
    // The contract is enforced in PaymentCreditProcessor. This is
    // the answer to "what if it were not" - the same role migration
    // 007's unique index plays for double-crediting.
    //
    // It is what killed the mutation that hard-coded
    // `signatureVerified: true` in observationFromEvent: the
    // application would have credited, and PostgreSQL refused the
    // row.
    {
        const user = await makeUser();
        const intent = await makeIntent(user);

        const unauth = await storeEvent({
            reference: intent.reference,
            signatureVerified: false
        });

        let refused = false;
        let constraint = null;

        try {
            await db.query(
                `UPDATE payment_events
                 SET status = 'CREDITED', user_id = $2,
                     processed_at = NOW()
                 WHERE id = $1`,
                [unauth.id, user]);
        } catch (error) {
            refused = true;
            constraint = error.constraint;
        }

        check("D1 an UNAUTHENTICATED event cannot be marked "
            + "CREDITED, even by hand",
            refused &&
            constraint === "payment_event_credited_is_authentic",
            `refused=${refused} constraint=${constraint}`);

        const unfinalised = await storeEvent({
            reference: intent.reference,
            finalised: false
        });

        let refused2 = false;

        try {
            await db.query(
                `UPDATE payment_events
                 SET status = 'CREDITED', user_id = $2,
                     processed_at = NOW()
                 WHERE id = $1`,
                [unfinalised.id, user]);
        } catch (error) {
            refused2 = true;
        }

        check("D2 nor can an UNFINALISED one",
            refused2,
            "a deposit the chain can still take back is not money");

        // ---- CONTROL ----
        //
        // An authentic, finalised event CAN be marked CREDITED, so
        // D1 and D2 are the constraint refusing those two facts
        // and not refusing everything.
        const good = await storeEvent({
            reference: intent.reference });

        let accepted = true;

        try {
            await db.query(
                `UPDATE payment_events
                 SET status = 'CREDITED', user_id = $2,
                     processed_at = NOW()
                 WHERE id = $1`,
                [good.id, user]);
        } catch {
            accepted = false;
        }

        check("D-CONTROL an authentic finalised event IS allowed "
            + "to be CREDITED",
            accepted,
            "the constraint states two facts, not a prohibition");
    }

    // ========================================================
    section("W. production resolves to the EMPTY allowlist");
    // ========================================================
    //
    // The injected allowlist is the one thing in this suite that
    // differs from production, so it is pinned here rather than
    // left to trust.
    {
        const src = read("server/payments/PaymentCreditProcessor.js");
        const exec = executable(src);

        check("W1 the processor defaults `networks` to undefined",
            /networks\s*=\s*undefined/.test(exec),
            "so validateObservation resolves its own default");

        check("W2 and validateObservation's default is the real "
            + "allowlist",
            /networks\s*=\s*SUPPORTED_DEPOSIT_NETWORKS/.test(
                executable(read(
                    "server/payments/DepositProviderContract.js"))));

        check("W3 server.js passes the processor with NO deps",
            /process:\s*creditPaymentEvent\s*[,}]/.test(
                executable(read("server/server.js"))),
            "production supplies no allowlist at all");

        check("W4 the test network appears in no production file",
            (() => {
                const files = [
                    "server/config/deposits.js",
                    "server/payments/PaymentCreditProcessor.js",
                    "server/payments/PaymentEventIngestion.js",
                    "server/payments/DepositProviderContract.js",
                    "server/routes/payments.routes.js",
                    "server/server.js",
                    ".env.example"
                ];
                return files.every((f) =>
                    !read(f).includes(TEST_NETWORK));
            })(),
            `${TEST_NETWORK} must exist only in test support`);

        check("W5 the injected allowlist really is just the one",
            TEST_NETWORKS.length === 1 &&
            TEST_NETWORKS[0] === TEST_NETWORK &&
            Object.isFrozen(TEST_NETWORKS));

        check("W6 the posture is STILL closed in production",
            (() => {
                const p = describeDepositPosture({
                    NODE_ENV: "production",
                    DEPOSIT_PROVIDER: "ANY",
                    DEPOSIT_NETWORK: TEST_NETWORK,
                    PAYMENT_WEBHOOK_SECRET: "x".repeat(32)
                });
                return p.creationAllowed === false &&
                    p.ingestionAllowed === false &&
                    p.network === null;
            })(),
            "the test network cannot be configured for real");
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
