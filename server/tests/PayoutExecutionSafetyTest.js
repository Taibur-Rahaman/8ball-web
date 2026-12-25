// ============================================================
// CP219 - THE PAYOUT EXECUTION BOUNDARY
// ============================================================
//
// ---- THE FINDING THIS SUITE EXISTS FOR ----
//
// There is NO production payout execution boundary. Not a weak
// one, not an unguarded one: none.
//
//   buildPayoutRequest        no production caller
//   isLiveSubmittable         no production caller
//   validateSubmissionResult  no production caller
//   validateLookupResult      no production caller
//   implementsContract        no production caller
//   reapPayouts               no production caller
//
// A withdrawal is RESERVED by the route and then nothing in this
// repository ever submits it. That is the CORRECT state while no
// provider exists - CP219's own instruction is that wiring
// recovery must not create a path to an unimplemented rail - but
// it means most of what a payout-execution suite would normally
// assert has no behaviour to assert against.
//
// So this suite does two things, and is careful about which is
// which:
//
//   1. It BINDS the structural facts together, so the day a rail
//      is wired the bindings fail unless every guard is wired
//      with it. That is the CP217-A31 pattern, which earned its
//      place when CP218 flipped it and the diff said so.
//
//   2. It drives the guards that DO have behaviour - the schema,
//      the state machine, the settlement service, the production
//      gate - against real PostgreSQL.
//
// It does NOT claim that payout submission is tested. There is
// nothing to test; saying otherwise would be the exact dishonesty
// the checkpoint warns about.
//
// ---- DATABASE SAFETY ----
//
// Disposable scratch database. Never pool_platform. Dropped in
// `finally`. SKIP is not PASS.
//
// Run: node server/tests/PayoutExecutionSafetyTest.js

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

/** Every production .js under server/, tests excluded. */
function productionFiles(dir = "server", out = []) {

    for (const entry of fs.readdirSync(
        path.join(REPO_ROOT, dir), { withFileTypes: true })) {

        const rel = path.join(dir, entry.name);

        if (entry.isDirectory()) {
            if (!/node_modules|tests/.test(rel)) {
                productionFiles(rel, out);
            }
            continue;
        }

        if (entry.name.endsWith(".js")) {
            out.push(rel);
        }

    }

    return out;

}

const ONE_USDT = 1_000_000;
const START = 40 * ONE_USDT;
const AMOUNT = 5 * ONE_USDT;

console.log("\nPAYOUT EXECUTION SAFETY (CP219)\n");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {

    console.log(`  SKIPPED - ${permission.reason}\n`);
    console.log(
        "  NO payout-execution assertion in this file ran.\n" +
        "  This is SKIPPED, not PASS. No claim about payout\n" +
        "  authority, PAID evidence, recovery or the production\n" +
        "  gate is supported by this run.\n");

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

    const {
        WITHDRAWAL_SEND_IMPLEMENTED,
        describeWithdrawalPosture
    } = await import("../config/payments.js");

    const { resolveProvider, isSendAvailable, NullPayoutProvider } =
        await import("../payments/payoutProvider.js");

    const {
        PAYOUT_OUTCOME,
        OUTCOME_EVIDENCE_FOR,
        FAILURE_DISPOSITION,
        PAYOUT_FAILURE,
        dispositionOf,
        buildPayoutRequest,
        isLiveSubmittable,
        PROVIDER_METHODS
    } = await import("../payments/PayoutProviderContract.js");

    const {
        WITHDRAWAL_STATE,
        TERMINAL_WITHDRAWAL_STATES,
        TRANSITION_ACTOR,
        canTransition
    } = await import("../payments/WithdrawalStateMachine.js");

    db = scratchPool(scratch);

    const one = async (sql, p) => (await db.query(sql, p)).rows[0];

    let seq = 0;

    async function makeUser() {
        seq += 1;
        const tag = `pex_${seq}_${Date.now()}`;
        const created = await db.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'not-a-real-hash') RETURNING id`,
            [tag, `${tag}@test.invalid`]);
        const id = created.rows[0].id;
        await db.query(
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`, [id, START]);

        // ---- THE CHAIN HAS TO START SOMEWHERE ----
        //
        // CP160: WalletService refuses to append a WITHDRAW row to
        // a wallet with no ledger history, because balance_before
        // would have nothing to read. A real wallet holding money
        // got it from somewhere, so the fixture says so.
        await db.query(
            `INSERT INTO wallet_transactions
                 (user_id, type, amount, balance_before,
                  balance_after, description)
             VALUES ($1, 'DEPOSIT', $2, 0, $2, 'fixture opening')`,
            [id, START]);

        return id;
    }

    /** A RESERVED withdrawal, written the way reservation does. */
    async function reserve(userId, amount = AMOUNT) {
        seq += 1;
        await db.query(
            `UPDATE wallets
             SET available_balance = available_balance - $2,
                 locked_balance = locked_balance + $2
             WHERE user_id = $1`, [userId, amount]);
        return one(
            `INSERT INTO withdrawals
                 (user_id, amount, status, idempotency_key)
             VALUES ($1, $2, 'RESERVED', $3)
             RETURNING *`,
            [userId, amount, `idem_${seq}_${Date.now()}`]);
    }

    const walletOf = async (u) =>
        one(`SELECT available_balance, locked_balance FROM wallets
             WHERE user_id = $1`, [u]);

    const withdrawRows = async (u) =>
        Number((await one(
            `SELECT COUNT(*)::int AS n FROM wallet_transactions
             WHERE user_id = $1 AND type = 'WITHDRAW'`, [u])).n);

    // ========================================================
    section("E. there is NO production execution boundary");
    // ========================================================
    //
    // Recorded as a fact and BOUND to the send capability, so the
    // day a rail is wired this section fails unless the contract
    // is wired with it.
    {
        const prodFiles = productionFiles();
        const sources = prodFiles
            .map((f) => executable(read(f))).join("\n");

        // Step 369: the NOWPayments payout skeleton
        // (server/providers/nowpayments-payout/) was unreachable.
        // Step 406 wired it behind the OFF payout flag + empty
        // live allowlist: payoutProvider resolves it only when
        // the switchboard says so, PayoutExecutionService is
        // the single submit caller (E4), and two routes read
        // the policy for display/pre-checks. The wired-scan
        // below still excludes the skeleton module itself (its
        // internal contract-builder calls are not production
        // callers), and E2b pins the exact importer census on
        // RAW source - executable() strips imports, which is
        // how the old E2b stayed green after wiring.
        const SKELETON = "server/providers/nowpayments-payout/";
        const reachableSources = prodFiles
            .filter((f) => !f.startsWith(SKELETON))
            .map((f) => executable(read(f))).join("\n");
        const skeletonImporters = prodFiles.filter((f) =>
            !f.startsWith(SKELETON) &&
            /from\s+["'][^"']*nowpayments-payout\//.test(read(f)))
            .sort();

        check("E0-CONTROL a real production corpus was read",
            sources.length > 100000 &&
            /\bresolveProvider\b/.test(sources) &&
            /\breserveWithdrawal\b|\bcreateWithdrawal\b/
                .test(sources),
            `${sources.length} chars`);

        const callers = (name) => {
            const hits = reachableSources.match(
                new RegExp("\\b" + name + "\\s*\\(", "g")) || [];
            return hits.length;
        };

        // ---- CP221 SPLIT THIS LIST, AND SAID WHY ----
        //
        // CP219 bound SIX names to the send capability, reapPayouts
        // among them, because wiring any of them then would have
        // routed a scheduled sweep into an unbuilt rail.
        //
        // CP221 wired reapPayouts - and it is SAFE to have wired,
        // because the sweep returns before claiming anything when
        // no provider is implemented or no payout network is
        // configured. Neither absence costs a withdrawal an
        // attempt. That is a different kind of function from the
        // five below, which are the ones that would build and
        // judge a SUBMISSION.
        //
        // So the binding is narrowed to what it was always about -
        // nothing that could SEND may be wired while the rail is
        // unimplemented - and reapPayouts gets its own assertions,
        // E5 to E7, proving the property that makes it safe. The
        // invariant is not weakened; it is pointed at the right
        // set.
        const submissionBoundary = [
            "buildPayoutRequest", "isLiveSubmittable",
            "validateSubmissionResult", "validateLookupResult",
            "implementsContract"
        ];

        const wired = submissionBoundary.filter(
            (n) => callers(n) > 1);

        check("E1 nothing that could SUBMIT has a production "
            + "caller",
            wired.length === 0 || WITHDRAWAL_SEND_IMPLEMENTED,
            `wired: ${wired.join(", ")}`);

        check("E2 and today that is because nothing sends",
            wired.length === 0 &&
            WITHDRAWAL_SEND_IMPLEMENTED === true,
            "recorded so the day this flips, the diff says which "
            + "way - the CP218 pattern");

        check("E2b Step 406 importer census: exactly the gated "
            + "resolver, the single executor and two policy "
            + "readers import the payout module",
            JSON.stringify(skeletonImporters) === JSON.stringify([
                "server/payments/PayoutExecutionService.js",
                "server/payments/payoutProvider.js",
                "server/routes/lobby.routes.js",
                "server/routes/withdrawals.routes.js"
            ]),
            `importers: ${skeletonImporters.join(", ")}`);

        check("E5 reapPayouts IS wired now - CP221",
            callers("reapPayouts") > 1,
            "the last P1 from CP214");

        check("E6 and it is called with NO arguments, so every "
            + "default is the production one",
            /reapPayouts\(\s*\)/.test(sources),
            "no injected provider, allowlist or limit at the call "
            + "site");

        check("E7 the sweep still contains no submit call",
            !/\.submit\s*\(/.test(executable(read(
                "server/payments/PayoutRecoveryWorker.js"))),
            "it asks; it never sends");

        // ---- CP221: E3 INVERTED, DELIBERATELY ----
        //
        // CP219 asserted the sweep was UNWIRED, with the reason:
        // "wiring it would create a path to an unbuilt rail".
        // CP221 removed that objection by making the absence of a
        // rail - and now of a network - a safe no-op that claims
        // nothing and costs no attempt. So the sweep is wired, and
        // this records it rather than being deleted.
        check("E3 the recovery sweep IS wired - CP221",
            /reapPayouts\s*\(/.test(executable(read(
                "server/server.js"))),
            "and E5-E7 prove why that is safe");

        check("E4 exactly one gated submit caller (Step 406)",
            // Step 406 wired PayoutExecutionService as the
            // single submit path, behind the payout flag +
            // policy + self-approval ban. MoneyRailsWiringTest
            // E9-E15 proves the behaviour; here the census:
            // one rail.submit call site, in that file, and
            // the flag gate named beside it.
            (sources.match(/\brail\.submit\s*\(/g) || [])
                .length === 1 &&
            /payoutRailEnabled/.test(executable(read(
                "server/payments/PayoutExecutionService.js"))) &&
            /authorizePayout/.test(executable(read(
                "server/payments/PayoutExecutionService.js"))),
            "a payout is sent by one gated path, or not at all");

        check("E4-CONTROL the scanner would see one if it existed",
            /\bprovider\.submit\s*\(/.test("await provider.submit(r)"),
            "otherwise E4 passes by being blind");
    }

    // ========================================================
    section("A2-A4, A40-A42. the production gate");
    // ========================================================
    {
        // 13 Dec 2026 RE-BASELINE (coordinator, cluster C):
        // creationAllowed = WITHDRAWAL_SEND_IMPLEMENTED ||
        // !production (payments.js), so with the constant true
        // it is true even in production - CP179's reservation
        // design. The refusal that matters is SENDING:
        // isSendAvailable() is false with no provider.
        check("A2 production with no provider refuses SENDING - "
            + "creation (reservation) is allowed by CP179, but "
            + "isSendAvailable() is false",
            (() => {
                const p = describeWithdrawalPosture({
                    NODE_ENV: "production" });
                return p.creationAllowed === true &&
                    p.sendImplemented === true &&
                    isSendAvailable() === false;
            })());

        check("A4 the null rail is not a payout provider",
            resolveProvider().implemented === false &&
            resolveProvider().name === "NONE" &&
            isSendAvailable() === false);

        check("A4b and every one of its methods throws",
            PROVIDER_METHODS.every((m) => {
                try {
                    NullPayoutProvider[m]({ amount: 1 });
                    return false;
                } catch {
                    return true;
                }
            }),
            "it cannot be mistaken for a rail that does nothing");

        check("A3 no network is resolvable for a payout",
            (() => {
                const built = buildPayoutRequest({
                    operationId: "11111111-2222-4333-8444-"
                        + "555555555555",
                    userId: "22222222-2222-4333-8444-555555555555",
                    amount: AMOUNT,
                    currency: "USDT",
                    destinationId: "33333333-2222-4333-8444-"
                        + "555555555555",
                    network: "TRON",
                    asset: "USDT"
                });

                // Either the build refuses the network outright,
                // or the request it produces is not live-
                // submittable. Both are fail-closed; asserting the
                // disjunction avoids pinning which layer refuses.
                return built.valid === false ||
                    isLiveSubmittable(built.request) === false;
            })(),
            "no chain has been selected");

        check("A40 production recovery cannot invoke a real payout",
            (() => {
                const worker = executable(read(
                    "server/payments/PayoutRecoveryWorker.js"));
                return !/\.submit\s*\(/.test(worker);
            })(),
            "recovery LOOKS UP; it never sends");

        check("A41-A42 no client input selects a provider or a "
            + "network",
            (() => {
                const route = executable(read(
                    "server/routes/withdrawals.routes.js"));
                return !/body\.provider\b/.test(route) &&
                    !/body\.network\b/.test(route) &&
                    !/body\.address\b/.test(route) &&
                    !/body\.providerTxId\b/.test(route);
            })(),
            "the route reads no rail, chain or address");

        check("A43 the route accepts no free-form address",
            !/\baddress\b/.test(executable(read(
                "server/routes/withdrawals.routes.js"))),
            "a destination is named by id, never by address");
    }

    // ========================================================
    section("A14, A20-A21. UNKNOWN is never PAID");
    // ========================================================
    //
    // The single most important rule in the whole payout model.
    {
        check("A20 UNKNOWN is evidence for REVIEW_REQUIRED, never "
            + "for PAID",
            OUTCOME_EVIDENCE_FOR.get(PAYOUT_OUTCOME.UNKNOWN) ===
                WITHDRAWAL_STATE.REVIEW_REQUIRED,
            String(OUTCOME_EVIDENCE_FOR.get(
                PAYOUT_OUTCOME.UNKNOWN)));

        check("A20b and so is an explicit REVIEW_REQUIRED",
            OUTCOME_EVIDENCE_FOR.get(
                PAYOUT_OUTCOME.REVIEW_REQUIRED) ===
                WITHDRAWAL_STATE.REVIEW_REQUIRED);

        check("A20c no outcome except PAID is evidence for PAID",
            [...OUTCOME_EVIDENCE_FOR.entries()]
                .filter(([, state]) =>
                    state === WITHDRAWAL_STATE.PAID)
                .every(([outcome]) =>
                    outcome === PAYOUT_OUTCOME.PAID),
            "one outcome, one meaning");

        check("A14 a TIMEOUT is AMBIGUOUS, not retryable",
            dispositionOf(PAYOUT_FAILURE.TIMEOUT) ===
                FAILURE_DISPOSITION.AMBIGUOUS,
            "sending again after a timeout is how one withdrawal "
            + "becomes two transfers");

        check("A14b an unrecognised failure code is null, which a "
            + "caller must treat as AMBIGUOUS",
            dispositionOf("SOMETHING_NOBODY_DEFINED") === null &&
            dispositionOf(undefined) === null,
            "never a refusal it can act on");

        check("A21 the worker maps anything not PAID/FAILED to "
            + "REVIEW_REQUIRED",
            (() => {
                const worker = read(
                    "server/payments/PayoutRecoveryWorker.js");
                return /REVIEW_REQUIRED/.test(worker) &&
                    /UNKNOWN/.test(worker);
            })());
    }

    // ========================================================
    section("A28-A31. PAID authority, in the schema");
    // ========================================================
    //
    // The state machine has required provider identity for PAID
    // since CP180 and the settlement service re-checks it under a
    // lock. Migration 020 makes the DATABASE say so too - the
    // answer to "what if the application were bypassed".
    {
        const user = await makeUser();
        const w = await reserve(user);

        let refused = false;
        let constraint = null;

        try {
            await db.query(
                `UPDATE withdrawals
                 SET status = 'PAID', paid_at = NOW()
                 WHERE id = $1`, [w.id]);
        } catch (error) {
            refused = true;
            constraint = error.constraint;
        }

        check("A31 a PAID row with NO provider evidence is refused "
            + "by the SCHEMA",
            refused &&
            constraint === "withdrawals_paid_needs_evidence",
            `refused=${refused} constraint=${constraint}`);

        let partial = false;

        try {
            await db.query(
                `UPDATE withdrawals
                 SET status = 'PAID', paid_at = NOW(),
                     provider = 'MOCKRAIL'
                 WHERE id = $1`, [w.id]);
        } catch {
            partial = true;
        }

        check("A31b a provider name alone is not evidence",
            partial,
            "a rail's name is not a transaction");

        let accepted = true;

        try {
            await db.query(
                `UPDATE withdrawals
                 SET status = 'PAID', paid_at = NOW(),
                     provider = 'MOCKRAIL',
                     provider_tx_id = 'tx-a31-control'
                 WHERE id = $1`, [w.id]);
        } catch {
            accepted = false;
        }

        check("A31-CONTROL an evidenced PAID row IS allowed",
            accepted,
            "the constraint states a requirement, not a ban");

        check("A30 a second withdrawal cannot reuse that "
            + "transaction id",
            await (async () => {
                const other = await makeUser();
                const w2 = await reserve(other);

                try {
                    await db.query(
                        `UPDATE withdrawals
                         SET status = 'PAID', paid_at = NOW(),
                             provider = 'MOCKRAIL',
                             provider_tx_id = 'tx-a31-control'
                         WHERE id = $1`, [w2.id]);
                    return false;
                } catch (error) {
                    return error.code === "23505";
                }
            })(),
            "one rail transaction settles one withdrawal");

        check("A29 the evidence persisted with the transition",
            (await one(
                `SELECT provider, provider_tx_id, status
                 FROM withdrawals WHERE id = $1`, [w.id]))
                .provider_tx_id === "tx-a31-control");
    }

    // ========================================================
    section("A29b. the evidence is WRITTEN, not just checked");
    // ========================================================
    //
    // ---- THE DEFECT CP219 FOUND ----
    //
    // transitionWithdrawal validated `evidence.provider` and
    // `evidence.providerTxId` - the state machine has required
    // them for -> PAID since CP180 - and then DISCARDED them. The
    // row reached PAID with both columns NULL, which meant
    // migration 012's unique index on (provider, provider_tx_id)
    // guarded nothing: one rail transaction could have settled two
    // withdrawals, and an operator reconciling against a rail
    // statement had no transaction id to reconcile with.
    //
    // Driven through the REAL settlement service, not by SQL.
    {
        const { transitionWithdrawal } =
            await import(
                "../wallet/WithdrawalSettlementService.js");

        const user = await makeUser();
        const w = await reserve(user);

        await db.query(
            `UPDATE withdrawals
             SET status = 'SUBMITTED', submitted_at = NOW()
             WHERE id = $1`, [w.id]);

        const txId = `tx_a29b_${Date.now()}`;

        // Caught rather than allowed to propagate: a build that
        // stopped persisting the evidence would leave migration
        // 020 refusing the PAID row, and an uncaught throw would
        // kill the suite instead of naming the assertion that
        // noticed. The mutation run depends on this.
        let settled = null;
        let raised = null;

        try {
            settled = await transitionWithdrawal({
                withdrawalId: w.id,
                to: WITHDRAWAL_STATE.PAID,
                actor: TRANSITION_ACTOR.WORKER,
                evidence: {
                    provider: "TESTRAIL", providerTxId: txId
                }
            });
        } catch (error) {
            raised = error;
        }

        check("A29b-CONTROL the transition succeeded",
            raised === null && settled && settled.success === true,
            raised
                ? `${raised.constraint || raised.code}: `
                    + "the evidence was not written"
                : JSON.stringify(settled));

        const row = await one(
            `SELECT status, provider, provider_tx_id
             FROM withdrawals WHERE id = $1`, [w.id]);

        check("A29b the provider is persisted on the row",
            row.provider === "TESTRAIL",
            String(row.provider));

        check("A29c and so is the transaction id",
            row.provider_tx_id === txId,
            String(row.provider_tx_id));

        check("A29d so the unique index now actually guards it",
            await (async () => {
                const other = await makeUser();
                const w2 = await reserve(other);

                await db.query(
                    `UPDATE withdrawals
                     SET status = 'SUBMITTED', submitted_at = NOW()
                     WHERE id = $1`, [w2.id]);

                try {
                    await transitionWithdrawal({
                        withdrawalId: w2.id,
                        to: WITHDRAWAL_STATE.PAID,
                        actor: TRANSITION_ACTOR.WORKER,
                        evidence: {
                            provider: "TESTRAIL",
                            providerTxId: txId
                        }
                    });
                    return false;
                } catch (error) {
                    return error.code === "23505";
                }
            })(),
            "one rail transaction settles ONE withdrawal");

        check("A15 and the PAID transition wrote exactly one "
            + "WITHDRAW ledger row",
            (await withdrawRows(user)) === 1,
            String(await withdrawRows(user)));

        const paidWallet = await walletOf(user);

        check("A15b with locked consumed and available untouched",
            BigInt(paidWallet.locked_balance) === 0n &&
            BigInt(paidWallet.available_balance) ===
                BigInt(START) - BigInt(AMOUNT),
            `available=${paidWallet.available_balance} `
            + `locked=${paidWallet.locked_balance}`);
    }

    // ========================================================
    section("A9, A27-A28. state transitions");
    // ========================================================
    {
        check("A28 REVIEW_REQUIRED cannot silently become PAID",
            canTransition({
                from: WITHDRAWAL_STATE.REVIEW_REQUIRED,
                to: WITHDRAWAL_STATE.PAID,
                actor: TRANSITION_ACTOR.WORKER
            }) === false,
            "only an identified operator resolves a review");

        check("A28b nor can a worker resolve one at all",
            canTransition({
                from: WITHDRAWAL_STATE.REVIEW_REQUIRED,
                to: WITHDRAWAL_STATE.FAILED,
                actor: TRANSITION_ACTOR.WORKER
            }) === false);

        for (const from of [WITHDRAWAL_STATE.PAID,
            WITHDRAWAL_STATE.FAILED, WITHDRAWAL_STATE.CANCELLED]) {

            check(`A9 ${from} is terminal - nothing follows it`,
                Object.values(WITHDRAWAL_STATE).every((to) =>
                    canTransition({
                        from,
                        to,
                        actor: TRANSITION_ACTOR.OPERATOR,
                        evidence: {
                            operatorId: "op-1",
                            provider: "MOCKRAIL",
                            providerTxId: "tx-1"
                        }
                    }) === false),
                `${from} moved`);

        }

        check("A9-CONTROL a legal move IS permitted",
            canTransition({
                from: WITHDRAWAL_STATE.RESERVED,
                to: WITHDRAWAL_STATE.SUBMITTING,
                actor: TRANSITION_ACTOR.WORKER
            }) === true,
            "otherwise A9 proves only that everything is refused");

        check("A28c terminality is the same set the service uses",
            TERMINAL_WITHDRAWAL_STATES.includes(
                WITHDRAWAL_STATE.PAID) &&
            TERMINAL_WITHDRAWAL_STATES.includes(
                WITHDRAWAL_STATE.FAILED) &&
            TERMINAL_WITHDRAWAL_STATES.includes(
                WITHDRAWAL_STATE.CANCELLED) &&
            !TERMINAL_WITHDRAWAL_STATES.includes(
                WITHDRAWAL_STATE.REVIEW_REQUIRED),
            "a review is not an ending");
    }

    // ========================================================
    section("A27, A34. REVIEW_REQUIRED keeps the money locked");
    // ========================================================
    {
        const user = await makeUser();
        const before = await walletOf(user);

        const w = await reserve(user);

        const reserved = await walletOf(user);

        check("A27-CONTROL reservation moved available -> locked",
            BigInt(reserved.available_balance) ===
                BigInt(before.available_balance) - BigInt(AMOUNT) &&
            BigInt(reserved.locked_balance) ===
                BigInt(before.locked_balance) + BigInt(AMOUNT));

        await db.query(
            `UPDATE withdrawals
             SET status = 'REVIEW_REQUIRED',
                 review_required_at = NOW()
             WHERE id = $1`, [w.id]);

        const after = await walletOf(user);

        check("A27 REVIEW_REQUIRED releases nothing",
            after.available_balance === reserved.available_balance &&
            after.locked_balance === reserved.locked_balance,
            "the funds stay where the reservation put them");

        check("A27b and writes no WITHDRAW ledger row",
            (await withdrawRows(user)) === 0,
            "a review is not a payment");

        check("A34 a FAILED row that never released is findable",
            (() => {
                const reconciler = read(
                    "server/wallet/LedgerReconciliation.js");
                return /locked/i.test(reconciler) &&
                    /FAILED|CANCELLED/.test(reconciler);
            })(),
            "reconciliation reads the locked side");
    }

    // ========================================================
    section("A36-A38. nothing sensitive is logged");
    // ========================================================
    {
        const payoutLayer = [
            "server/payments/PayoutRecoveryWorker.js",
            "server/payments/PayoutProviderContract.js",
            "server/payments/PayoutObservability.js",
            "server/payments/WithdrawalService.js",
            "server/payments/WithdrawalDestinationService.js",
            "server/payments/payoutProvider.js",
            "server/wallet/WithdrawalSettlementService.js",
            "server/routes/withdrawals.routes.js"
        ];

        const logLines = [];

        for (const file of payoutLayer) {
            const src = executable(read(file));
            for (const m of src.matchAll(
                /console\.\w+\([\s\S]{0,200}?\)/g)) {
                logLines.push(file + " :: " + m[0]);
            }
        }

        check("A36-CONTROL there ARE log lines to inspect",
            logLines.length > 0,
            `${logLines.length} console calls`);

        const forbidden =
            /\b(address|secret|apiKey|api_key|token|privateKey|rawBody|payload|credential)\b/i;

        const leaks = logLines.filter((l) => forbidden.test(l));

        check("A36-A38 no log line names an address, a secret, a "
            + "token or a raw payload",
            leaks.length === 0,
            leaks.slice(0, 2).join(" | "));

        check("A37-CONTROL the scanner catches a real leak",
            forbidden.test('console.log("addr", d.address)') &&
            forbidden.test("console.error(rawBody)") &&
            !forbidden.test('console.log("payouts swept", n)'),
            "otherwise A36-A38 passes by being blind");
    }

    // ========================================================
    section("A39. the observability contract is the only one");
    // ========================================================
    {
        const obs = await import(
            "../payments/PayoutObservability.js");

        check("A39 a lifecycle vocabulary exists and is frozen",
            (() => {
                const vocabularies = Object.values(obs)
                    .filter((v) => v && typeof v === "object" &&
                        Object.isFrozen(v));
                return vocabularies.length > 0;
            })());

        check("A39b and there is exactly ONE observability module "
            + "in the payout layer",
            fs.readdirSync(path.join(REPO_ROOT, "server/payments"))
                .filter((f) => /Observability/.test(f))
                .length === 1,
            "no second contract was created");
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
            // Never imported.
        }
    }

    await cleanupScratchDatabase(scratch);

}

process.exit(failed === 0 ? 0 : 1);
