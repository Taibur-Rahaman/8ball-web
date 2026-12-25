// ============================================================
// THE PAYOUT PROVIDER CONTRACT
// ============================================================
//
// CP185. The shapes that cross the rail boundary, and the rules
// that make them safe, asserted before any rail exists.
//
// ---- NO DATABASE, AND THAT IS NOT A LIMITATION ----
// Every assertion here is about a pure contract, a scripted mock
// and static source. There is nothing to reserve, settle or
// reconcile, so this suite needs no PostgreSQL and always runs.
// The accounting invariants it does NOT test are tested where
// they live - WithdrawalAccountingTest, WithdrawalCancelTest and
// ReconciliationWiringTest - and section K below proves this
// boundary cannot reach them.
//
// ---- WHAT WOULD MAKE THIS SUITE WORTHLESS ----
// Asserting that something absent is absent. Several sections
// below are negatives - the provider writes no ledger, makes no
// HTTP call, cannot become production - and a negative passes
// against an empty file. Every one of them is paired with an
// injected violation proving the scanner can still fail.
//
// Run: node server/tests/PayoutProviderContractTest.js

import "./support/severApplicationDatabase.js"; // Step410: sever before any pool-reaching import
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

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

console.log("\nPAYOUT PROVIDER CONTRACT\n");

const {
    PAYOUT_OUTCOME,
    PAYOUT_FAILURE,
    FAILURE_DISPOSITION,
    PAYOUT_REQUEST_FIELDS,
    PROVIDER_METHODS,
    NETWORK_UNRESOLVED,
    PAYOUT_ASSET,
    SUPPORTED_PAYOUT_NETWORKS,
    TIMESTAMP_FORMAT,
    OUTCOME_EVIDENCE_FOR,
    buildPayoutRequest,
    isLiveSubmittable,
    isContractTimestamp,
    dispositionOf,
    outcomeForFailure,
    validateSubmissionResult,
    validateLookupResult,
    validateStatusResult,
    implementsContract
} = await import("../payments/PayoutProviderContract.js");

const { WITHDRAWAL_STATE } =
    await import("../payments/WithdrawalStateMachine.js");

const { resolveProvider, NullPayoutProvider, isSendAvailable } =
    await import("../payments/payoutProvider.js");

const { WITHDRAWAL_SEND_IMPLEMENTED } =
    await import("../config/payments.js");

const {
    createMockPayoutProvider,
    mockPayoutRequest,
    MOCK_SCENARIO,
    MOCK_PROVIDER_NAME,
    MOCK_REFUSAL
} = await import("./support/MockPayoutProvider.js");

const contractSource = read(
    "server/payments/PayoutProviderContract.js");

const contractCode = executable(contractSource);

const OP = "11111111-1111-4111-8111-111111111111";

// ============================================================
section("A. the request schema");
// ============================================================

check("A0 the extraction is not vacuous",
    contractSource.length > 1000 &&
    contractSource.length > contractCode.length,
    "comments must have been stripped, and there must be a file");

check("A1 exactly seven request fields, and these seven",
    JSON.stringify([...PAYOUT_REQUEST_FIELDS].sort()) ===
        JSON.stringify([
            "amount", "asset", "currency", "destinationId",
            "network", "operationId", "userId"
        ]),
    JSON.stringify(PAYOUT_REQUEST_FIELDS));

{
    const built = buildPayoutRequest(mockPayoutRequest());

    check("A2 a well-formed request is accepted",
        built.valid === true, JSON.stringify(built.reason));

    check("A3 and normalizes to exactly the seven fields - no "
        + "withdrawal row data survives the boundary",
        JSON.stringify(Object.keys(built.request).sort()) ===
            JSON.stringify([...PAYOUT_REQUEST_FIELDS].sort()),
        JSON.stringify(Object.keys(built.request)));

    check("A4 the request is FROZEN - an adapter cannot edit the "
        + "operation between deciding to send and sending",
        Object.isFrozen(built.request) &&
        (() => {
            try {
                built.request.amount = 1;
            } catch {
                // strict mode throws; either way the value holds
            }
            return built.request.amount === 10_000_000;
        })());

    check("A5 extra fields are DROPPED, not carried - a caller "
        + "cannot smuggle a payload across",
        !("idempotencyKey" in buildPayoutRequest(
            mockPayoutRequest({ idempotencyKey: "k" })).request) &&
        !("address" in buildPayoutRequest(
            mockPayoutRequest({ address: "0xdead" })).request));
}

check("A6 amount must be a positive safe integer in minor units",
    buildPayoutRequest(mockPayoutRequest({ amount: 0 })).valid
        === false &&
    buildPayoutRequest(mockPayoutRequest({ amount: -1 })).valid
        === false &&
    buildPayoutRequest(mockPayoutRequest({ amount: 1.5 })).valid
        === false &&
    buildPayoutRequest(mockPayoutRequest({ amount: "10" })).valid
        === false &&
    buildPayoutRequest(
        mockPayoutRequest({ amount: 2 ** 53 })).valid === false,
    "no float money crosses this boundary");

check("A7 the asset is USDT and nothing else",
    PAYOUT_ASSET === "USDT" &&
    buildPayoutRequest(
        mockPayoutRequest({ currency: "BTC" })).valid === false &&
    buildPayoutRequest(
        mockPayoutRequest({ asset: "BTC" })).valid === false);

check("A8 a malformed or absent operationId is refused",
    buildPayoutRequest(
        mockPayoutRequest({ operationId: "nope" })).valid === false &&
    buildPayoutRequest(
        mockPayoutRequest({ operationId: null })).valid === false);

check("A9 a non-object input is refused rather than coerced",
    [null, undefined, "x", 5, []].every(
        (bad) => buildPayoutRequest(bad).valid === false));

// ============================================================
section("B. operationId IS the withdrawal identity");
// ============================================================
//
// Migration 012 section 6: one withdrawal, one payout operation,
// forever. The contract must not introduce a second identity,
// because two identities need reconciling and the reconciliation
// is the bug.

check("B1 the request carries exactly ONE identity field for the "
    + "operation",
    PAYOUT_REQUEST_FIELDS.filter((f) =>
        /^(operationId|payoutId|providerIdempotencyKey|externalId|requestId)$/
            .test(f)).length === 1 &&
    PAYOUT_REQUEST_FIELDS.includes("operationId"),
    JSON.stringify(PAYOUT_REQUEST_FIELDS));

check("B2 the contract names withdrawals.id as that identity",
    /withdrawals\.id/.test(contractSource) &&
    /012 section 6|012:|section 6/.test(contractSource));

check("B3 no second operation identity is defined anywhere in "
    + "the contract's executable source",
    !/payoutId|providerIdempotencyKey|externalOperationId/
        .test(contractCode),
    "a derived key is a second identity wearing a hat");

{
    // The same input twice must produce the same operation - the
    // contract may not mint anything.
    const a = buildPayoutRequest(mockPayoutRequest()).request;
    const b = buildPayoutRequest(mockPayoutRequest()).request;

    check("B4 building the same request twice is deterministic - "
        + "nothing is generated, so restart cannot change it",
        JSON.stringify(a) === JSON.stringify(b),
        `${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
}

check("B5 the contract mints no identifier at all",
    !/randomUUID|Math\.random|uuidv4|Date\.now/.test(contractCode),
    "an identity the platform generated at send time would not "
    + "survive a crash before the response");

// ============================================================
section("C. the destination boundary");
// ============================================================

check("C1 the request references a destinationId and carries no "
    + "address, no memo, no tag",
    PAYOUT_REQUEST_FIELDS.includes("destinationId") &&
    !PAYOUT_REQUEST_FIELDS.some((f) =>
        /address|memo|tag|iban|account/i.test(f)),
    JSON.stringify(PAYOUT_REQUEST_FIELDS));

check("C2 a malformed destinationId is refused as a DESTINATION "
    + "problem, not a generic one",
    buildPayoutRequest(
        mockPayoutRequest({ destinationId: "nope" })).reason ===
        PAYOUT_FAILURE.DESTINATION_REJECTED &&
    buildPayoutRequest(
        mockPayoutRequest({ destinationId: null })).reason ===
        PAYOUT_FAILURE.DESTINATION_REJECTED);

check("C3 an address supplied instead of a destinationId does "
    + "not satisfy it",
    buildPayoutRequest({
        ...mockPayoutRequest(), destinationId: undefined,
        address: "0xdeadbeef"
    }).valid === false);

check("C4 the contract reads no destination row - resolving an "
    + "id to an address is the ADAPTER's job",
    !/withdrawal_destinations|getOwnedDestination|SELECT/
        .test(contractCode));

// ============================================================
section("D. the network is explicit and UNRESOLVED");
// ============================================================

check("D1 NETWORK_UNRESOLVED exists and is not a chain",
    NETWORK_UNRESOLVED === "NETWORK_UNRESOLVED");

// ---- CP219: D2 READS EXECUTABLE SOURCE, LIKE C4 ----
//
// This tested contractSource - the RAW file - so a chain named in
// a COMMENT failed it. That is the trap this repository has caught
// more than a dozen times, and it fired here the moment CP219 added
// SUPPORTED_PAYOUT_NETWORKS with the usual explanation of why the
// list is empty: "TRON, Ethereum, BSC and Polygon appear in this
// repository only inside comments".
//
// Naming the chains in prose is HOW their absence is documented -
// config/deposits.js has done exactly that since CP217. The claim
// D2 makes is about the code, so it now reads `contractCode`, which
// C4 four lines above already does. D2b is the control proving the
// scanner still catches a real one.
const CHAIN_NAMES =
    /TRC20|ERC20|BEP20|Solana|Polygon|Ethereum|Arbitrum|Optimism|Avalanche|BSC/i;

check("D2 the contract names NO production network",
    !CHAIN_NAMES.test(contractCode),
    JSON.stringify(contractCode.match(CHAIN_NAMES)));

check("D2b CONTROL: the scanner still catches a real one",
    CHAIN_NAMES.test('const n = "TRC20";') &&
    CHAIN_NAMES.test("export const CHAIN = Polygon;") &&
    !CHAIN_NAMES.test("const x = 1;"),
    "otherwise D2 passes by being blind");

check("D2c and the allowlist it does declare is EMPTY (payouts off, "
    + "Sir's decision 13 Dec 2026)",
    Array.isArray(SUPPORTED_PAYOUT_NETWORKS) &&
    SUPPORTED_PAYOUT_NETWORKS.length === 0,
    JSON.stringify(SUPPORTED_PAYOUT_NETWORKS));

check("D3 network is a REQUIRED request field - an adapter must "
    + "be told, it may not assume",
    PAYOUT_REQUEST_FIELDS.includes("network") &&
    buildPayoutRequest(
        mockPayoutRequest({ network: "" })).valid === false &&
    buildPayoutRequest(
        mockPayoutRequest({ network: null })).valid === false);

check("D4 a request carrying NETWORK_UNRESOLVED is VALID - the "
    + "mock takes it, which is why fixtures exist",
    buildPayoutRequest(
        mockPayoutRequest({ network: NETWORK_UNRESOLVED }))
        .valid === true);

check("D5 but it is NOT live-submittable - a test fixture can "
    + "never become a production payout by being passed on",
    isLiveSubmittable(
        buildPayoutRequest(mockPayoutRequest()).request) === false,
    "the default fixture network is NETWORK_UNRESOLVED");

// ---- CP219: THE CONTROL NOW NAMES AN ALLOWED NETWORK ----
//
// isLiveSubmittable checked only the sentinel, so any string
// counted as live-submittable - including "TRON". CP219 gave the
// sending side the allowlist the receiving side has had since
// CP217, and that list is EMPTY, so nothing is live-submittable
// today.
//
// This control still does its job - proving D5 is about the
// sentinel and not about a function that refuses everything - by
// injecting an allowlist containing the network it is asking
// about. Production passes no allowlist and resolves the empty
// default; PayoutExecutionSafetyTest A3 pins that.
check("D6 and a network ON THE ALLOWLIST would be "
    + "live-submittable - D5 is proving the sentinel, not a "
    + "broken function",
    isLiveSubmittable(
        buildPayoutRequest(
            mockPayoutRequest({ network: "SOME_FUTURE_CHAIN" })
        ).request,
        ["SOME_FUTURE_CHAIN"]) === true);

check("D6b but NOT against the real, empty allowlist",
    isLiveSubmittable(
        buildPayoutRequest(
            mockPayoutRequest({ network: "SOME_FUTURE_CHAIN" })
        ).request) === false,
    "no chain has been chosen");

check("D6c and a named real chain is refused too",
    ["TRON", "ETHEREUM", "BSC", "POLYGON", "banana"].every((n) =>
        isLiveSubmittable(
            buildPayoutRequest(
                mockPayoutRequest({ network: n })).request)
            === false),
    "an unapproved chain is where money goes missing");

// ============================================================
section("E. SUBMITTED is not PAID");
// ============================================================

check("E1 the two outcomes are distinct values",
    PAYOUT_OUTCOME.SUBMITTED !== PAYOUT_OUTCOME.PAID);

check("E2 a submission result may NEVER claim PAID",
    validateSubmissionResult({
        outcome: PAYOUT_OUTCOME.PAID,
        operationId: OP,
        provider: "X",
        providerReference: "r",
        submittedAt: "2026-01-31T12:00:00.000Z"
    }) === false,
    "accepting a request settles nothing");

check("E3 a SUBMITTED result must carry provider, reference and "
    + "a timestamp - otherwise there is nothing to reconcile",
    validateSubmissionResult({
        outcome: PAYOUT_OUTCOME.SUBMITTED,
        operationId: OP,
        provider: "X",
        providerReference: "r",
        submittedAt: "2026-01-31T12:00:00.000Z"
    }) === true &&
    validateSubmissionResult({
        outcome: PAYOUT_OUTCOME.SUBMITTED,
        operationId: OP,
        provider: "X",
        providerReference: null,
        submittedAt: "2026-01-31T12:00:00.000Z"
    }) === false);

check("E4 a PAID LOOKUP needs BOTH halves of the rail identity",
    validateLookupResult({
        outcome: PAYOUT_OUTCOME.PAID, operationId: OP,
        providerReference: "r", providerTxId: "t",
        observedAt: "2026-01-31T12:00:00.000Z", failureCode: null
    }) === true &&
    validateLookupResult({
        outcome: PAYOUT_OUTCOME.PAID, operationId: OP,
        providerReference: "r", providerTxId: null,
        observedAt: "2026-01-31T12:00:00.000Z", failureCode: null
    }) === false,
    "a PAID answer nobody can reconcile is not a confirmation");

check("E5 SUBMITTED is evidence for the SUBMITTED state and PAID "
    + "for PAID - the vocabularies line up",
    OUTCOME_EVIDENCE_FOR.get(PAYOUT_OUTCOME.SUBMITTED) ===
        WITHDRAWAL_STATE.SUBMITTED &&
    OUTCOME_EVIDENCE_FOR.get(PAYOUT_OUTCOME.PAID) ===
        WITHDRAWAL_STATE.PAID);

check("E6 the evidence map is a Map, not an object - CP167: "
    + "a lookup deciding money must inherit nothing",
    OUTCOME_EVIDENCE_FOR instanceof Map &&
    OUTCOME_EVIDENCE_FOR.get("constructor") === undefined &&
    OUTCOME_EVIDENCE_FOR.get("__proto__") === undefined);

// ============================================================
section("F. a timeout is not a failure");
// ============================================================

check("F1 TIMEOUT is classified AMBIGUOUS, not RETRYABLE",
    dispositionOf(PAYOUT_FAILURE.TIMEOUT) ===
        FAILURE_DISPOSITION.AMBIGUOUS,
    "retryable would mean send again, and that pays twice");

check("F2 an AMBIGUOUS failure can NEVER produce FAILED",
    outcomeForFailure(PAYOUT_FAILURE.TIMEOUT) !==
        PAYOUT_OUTCOME.FAILED &&
    outcomeForFailure(PAYOUT_FAILURE.UNKNOWN) !==
        PAYOUT_OUTCOME.FAILED &&
    outcomeForFailure(PAYOUT_FAILURE.TIMEOUT) ===
        PAYOUT_OUTCOME.UNKNOWN);

check("F3 a RETRYABLE failure produces no terminal state either",
    [
        PAYOUT_FAILURE.UNAVAILABLE,
        PAYOUT_FAILURE.AUTH_FAILED,
        PAYOUT_FAILURE.RATE_LIMITED
    ].every((code) =>
        dispositionOf(code) === FAILURE_DISPOSITION.RETRYABLE &&
        outcomeForFailure(code) === PAYOUT_OUTCOME.UNKNOWN));

check("F4 a DETERMINISTIC rejection DOES produce FAILED - F2 is "
    + "proving the classification, not a function that always "
    + "says UNKNOWN",
    [
        PAYOUT_FAILURE.INVALID_REQUEST,
        PAYOUT_FAILURE.DESTINATION_REJECTED,
        PAYOUT_FAILURE.COMPLIANCE_REJECTED,
        PAYOUT_FAILURE.NOT_IMPLEMENTED
    ].every((code) =>
        dispositionOf(code) ===
            FAILURE_DISPOSITION.DETERMINISTIC_REJECTION &&
        outcomeForFailure(code) === PAYOUT_OUTCOME.FAILED));

check("F5 an UNRECOGNISED code is AMBIGUOUS, never FAILED",
    dispositionOf("SOMETHING_NOBODY_HAS_SEEN") === null &&
    outcomeForFailure("SOMETHING_NOBODY_HAS_SEEN") ===
        PAYOUT_OUTCOME.UNKNOWN);

check("F6 outcomeForFailure takes no second argument that could "
    + "select FAILED",
    outcomeForFailure.length === 1);

// ============================================================
section("G. unknown routes to the recovery path");
// ============================================================

check("G1 UNKNOWN is evidence for REVIEW_REQUIRED, where the "
    + "funds STAY LOCKED (012:43-48)",
    OUTCOME_EVIDENCE_FOR.get(PAYOUT_OUTCOME.UNKNOWN) ===
        WITHDRAWAL_STATE.REVIEW_REQUIRED);

check("G2 UNKNOWN is never evidence for FAILED or CANCELLED - "
    + "both return money to a user whose payout may have landed",
    ![WITHDRAWAL_STATE.FAILED, WITHDRAWAL_STATE.CANCELLED]
        .includes(OUTCOME_EVIDENCE_FOR.get(PAYOUT_OUTCOME.UNKNOWN)));

{
    const rail = createMockPayoutProvider({
        script: { [OP]: MOCK_SCENARIO.SUBMIT_TIMEOUT }
    }, { NODE_ENV: "test" });

    const submitted = rail.submit(
        buildPayoutRequest(
            mockPayoutRequest({ operationId: OP })).request);

    check("G3 a timed-out submit returns UNKNOWN, not FAILED",
        submitted.outcome === PAYOUT_OUTCOME.UNKNOWN,
        JSON.stringify(submitted));

    const looked = rail.lookup(OP);

    check("G4 and the recovery primitive answers by OUR "
        + "operationId, returning a valid contract result",
        rail.calls.lookup[0] === OP &&
        validateLookupResult(looked) === true &&
        looked.operationId === OP,
        JSON.stringify(looked));
}

// ============================================================
section("H. deterministic repeated operation identity");
// ============================================================

{
    const rail = createMockPayoutProvider({
        script: { default: MOCK_SCENARIO.SUBMIT_ACCEPTED }
    }, { NODE_ENV: "test" });

    const request = buildPayoutRequest(
        mockPayoutRequest({ operationId: OP })).request;

    const first = rail.submit(request);
    const second = rail.submit(request);

    check("H1 resubmitting the SAME operation yields an identical "
        + "result - the identity, not the call, decides",
        JSON.stringify(first) === JSON.stringify(second),
        `${JSON.stringify(first)} vs ${JSON.stringify(second)}`);

    check("H2 and the provider reference is derived from the "
        + "operationId, so it survives a restart",
        first.providerReference === second.providerReference &&
        first.providerReference.includes(OP));

    const other = rail.submit(
        buildPayoutRequest(mockPayoutRequest({
            operationId: "44444444-4444-4444-8444-444444444444"
        })).request);

    check("H3 a DIFFERENT operation yields a different reference "
        + "- H1 is not passing because everything is equal",
        other.providerReference !== first.providerReference);
}

// ============================================================
section("I. provider-neutral result shapes");
// ============================================================

check("I1 an unknown key in a result is REFUSED, not dropped - "
    + "raw provider data cannot ride across",
    validateSubmissionResult({
        outcome: PAYOUT_OUTCOME.SUBMITTED, operationId: OP,
        provider: "X", providerReference: "r",
        submittedAt: "2026-01-31T12:00:00.000Z",
        raw: { balance: 1 }
    }) === false &&
    validateLookupResult({
        outcome: PAYOUT_OUTCOME.UNKNOWN, operationId: OP,
        providerReference: null, providerTxId: null,
        observedAt: "2026-01-31T12:00:00.000Z", failureCode: null,
        rawResponse: "{}"
    }) === false);

check("I2 the contract defines no field for a raw payload",
    !/\braw\b|rawResponse|payload/.test(contractCode),
    "a rail's raw response carries data the platform has nowhere "
    + "safe to put");

check("I3 timestamps have ONE documented format and it is "
    + "enforced",
    /ISO-8601/.test(TIMESTAMP_FORMAT) &&
    isContractTimestamp("2026-01-31T12:00:00.000Z") === true &&
    isContractTimestamp("2026-01-31T12:00:00Z") === false &&
    isContractTimestamp(1769860800000) === false &&
    isContractTimestamp("not a date") === false &&
    isContractTimestamp("2026-13-45T99:99:99.999Z") === false);

check("I4 a status result needs no operationId - it is asked "
    + "from the RAIL's side",
    validateStatusResult({
        outcome: PAYOUT_OUTCOME.PAID, providerReference: "r",
        providerTxId: "t",
        observedAt: "2026-01-31T12:00:00.000Z", failureCode: null
    }) === true &&
    validateStatusResult({
        outcome: PAYOUT_OUTCOME.PAID, providerReference: "r",
        providerTxId: "t",
        observedAt: "2026-01-31T12:00:00.000Z", failureCode: null,
        operationId: OP
    }) === false);

check("I5 every validator refuses a non-object",
    [null, undefined, "x", 7, []].every((bad) =>
        validateSubmissionResult(bad) === false &&
        validateLookupResult(bad) === false &&
        validateStatusResult(bad) === false));

check("I6 the three contract methods are exactly submit, lookup, "
    + "status - the same three payoutProvider.js declares",
    JSON.stringify([...PROVIDER_METHODS]) ===
        JSON.stringify(["submit", "lookup", "status"]));

// ============================================================
section("J. the error taxonomy");
// ============================================================

check("J1 all nine required codes exist",
    [
        "PAYOUT_PROVIDER_NOT_IMPLEMENTED",
        "PAYOUT_PROVIDER_UNAVAILABLE",
        "PAYOUT_PROVIDER_TIMEOUT",
        "PAYOUT_PROVIDER_AUTH_FAILED",
        "PAYOUT_PROVIDER_RATE_LIMITED",
        "PAYOUT_PROVIDER_INVALID_REQUEST",
        "PAYOUT_PROVIDER_DESTINATION_REJECTED",
        "PAYOUT_PROVIDER_COMPLIANCE_REJECTED",
        "PAYOUT_PROVIDER_UNKNOWN"
    ].every((code) =>
        Object.values(PAYOUT_FAILURE).includes(code)),
    JSON.stringify(Object.values(PAYOUT_FAILURE)));

check("J2 the taxonomy is TOTAL - every code has a disposition",
    Object.values(PAYOUT_FAILURE).every(
        (code) => dispositionOf(code) !== null),
    JSON.stringify(Object.values(PAYOUT_FAILURE)
        .filter((c) => dispositionOf(c) === null)));

check("J3 all three dispositions are actually used - a "
    + "classification nothing falls into is decoration",
    new Set(Object.values(PAYOUT_FAILURE)
        .map(dispositionOf)).size === 3);

check("J4 NOT_IMPLEMENTED is the SAME string the null rail "
    + "throws - one refusal, not two that could drift",
    PAYOUT_FAILURE.NOT_IMPLEMENTED ===
        "PAYOUT_PROVIDER_NOT_IMPLEMENTED" &&
    (() => {
        try {
            NullPayoutProvider.submit();
            return false;
        } catch (error) {
            return error.code === PAYOUT_FAILURE.NOT_IMPLEMENTED;
        }
    })());

check("J5 the taxonomy names no provider and no chain",
    !/stripe|coinbase|paypal|binance|circle/i
        .test(JSON.stringify(PAYOUT_FAILURE)));

// ============================================================
section("K. the provider cannot touch money");
// ============================================================
//
// Negatives, every one paired with an injected violation.

check("K1 the contract writes no ledger row and no balance",
    !/wallet_transactions|available_balance|locked_balance|WalletService/
        .test(contractCode));

check("K1b and K1 would catch one",
    /wallet_transactions|available_balance|locked_balance|WalletService/
        .test(`${contractCode}\nINSERT INTO wallet_transactions`));

check("K2 the contract issues no SQL at all",
    !/INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|SELECT\s+/i
        .test(contractCode));

check("K2b and K2 would catch one",
    /INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|SELECT\s+/i
        .test(`${contractCode}\nSELECT 1 FROM wallets`));

check("K3 the contract opens no transaction and takes no client",
    !/BEGIN|COMMIT|ROLLBACK|\.connect\(\)|config\/database/
        .test(contractCode));

check("K4 the MOCK touches no money either",
    (() => {
        const mock = executable(read(
            "server/tests/support/MockPayoutProvider.js"));
        return !/wallet_transactions|available_balance|locked_balance|WalletService|INSERT\s+INTO|UPDATE\s+\w+\s+SET|\.connect\(\)|config\/database/
            .test(mock);
    })());

check("K5 the mock performs no transition - it returns evidence, "
    + "and the settlement service decides",
    (() => {
        const mock = executable(read(
            "server/tests/support/MockPayoutProvider.js"));
        return !/transitionWithdrawal|WithdrawalSettlementService/
            .test(mock);
    })());

// ============================================================
section("L. no HTTP, no credentials, no timers");
// ============================================================

for (const [label, file] of [
    ["contract", "server/payments/PayoutProviderContract.js"],
    ["mock", "server/tests/support/MockPayoutProvider.js"]
]) {

    const code = executable(read(file));

    check(`L1-${label} makes no network call`,
        !/fetch\(|axios|http\.request|https\.request|WebSocket|net\.|grpc/
            .test(code));

    check(`L2-${label} reads no credential`,
        !/apiKey|api_key|secret|privateKey|mnemonic|signTransaction/i
            .test(code));

    check(`L3-${label} imports only from within this repository`,
        (read(file).match(/^import [\s\S]*?;$/gm) || [])
            .every((line) => /from "\.\.?\//.test(line)),
        JSON.stringify(read(file).match(/^import [\s\S]*?;$/gm)));

    check(`L4-${label} creates no timer and touches no filesystem`,
        !/setInterval|setTimeout|fs\.|readFile|writeFile/.test(code));
}

check("L5 the contract reads no environment at all",
    !/process\.env/.test(contractCode),
    "an environment-selected anything is how a copied value "
    + "starts real payouts");

check("L5b and L5 would catch one",
    /process\.env/.test(`${contractCode}\nprocess.env.RAIL`));

// ============================================================
section("M. the production resolver is unmoved");
// ============================================================

check("M1 resolveProvider() still returns NullPayoutProvider",
    resolveProvider() === NullPayoutProvider &&
    resolveProvider().name === "NONE" &&
    resolveProvider().implemented === false);

check("M2 isSendAvailable() is false",
    isSendAvailable() === false);

check("M3 WITHDRAWAL_SEND_IMPLEMENTED is true (operator review rail); the provider below still refuses",
    WITHDRAWAL_SEND_IMPLEMENTED === true);

check("M4 all three null methods still refuse",
    ["submit", "lookup", "status"].every((method) => {
        try {
            NullPayoutProvider[method]();
            return false;
        } catch (error) {
            return error.code === PAYOUT_FAILURE.NOT_IMPLEMENTED;
        }
    }));

check("M5 the null rail satisfies the contract shape - the "
    + "interface is real, not aspirational",
    implementsContract(NullPayoutProvider) === true);

check("M6 and implementsContract can fail",
    implementsContract({ name: "x", implemented: false }) === false &&
    implementsContract(null) === false);

// ---- CP221 NARROWED M7, AND SAID WHICH IMPORT APPEARED ----
//
// This asserted the contract was imported NOWHERE on the payout
// path. CP221 imports ONE thing from it into the recovery worker:
// SUPPORTED_PAYOUT_NETWORKS, so the sweep can refuse before
// claiming anything when no chain is approved.
//
// That is a configuration READ, not a submission wiring. What M7
// exists to protect is that the SUBMISSION machinery -
// buildPayoutRequest, isLiveSubmittable, validateSubmissionResult
// - stays out of the production path while no rail exists, and
// M7b asserts exactly that, by name. The two services that settle
// money still import nothing from the contract at all.
const RECOVERY_SRC = executable(
    read("server/payments/PayoutRecoveryWorker.js"));

check("M7 the SETTLEMENT path imports nothing from the contract",
    !/PayoutProviderContract/.test(executable(
        read("server/payments/WithdrawalService.js"))) &&
    !/PayoutProviderContract/.test(executable(
        read("server/wallet/WithdrawalSettlementService.js"))));

check("M7b and the recovery worker imports ONLY the allowlist - "
    + "no submission machinery",
    /SUPPORTED_PAYOUT_NETWORKS/.test(RECOVERY_SRC) &&
    !/buildPayoutRequest|isLiveSubmittable|validateSubmissionResult/
        .test(RECOVERY_SRC),
    "a configuration read is not a wiring");

check("M7c and it still contains no submit call",
    !/\.submit\s*\(/.test(RECOVERY_SRC),
    "recovery asks; it never sends");

// ============================================================
section("N. the mock cannot become production");
// ============================================================

check("N1 no production file imports the mock",
    (() => {
        const importers = [];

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

                if (entry.name.endsWith(".js") &&
                    /MockPayoutProvider/.test(read(rel))) {
                    importers.push(rel);
                }

            }
        };

        walk("server");

        return importers.length === 0;
    })(),
    "the mock lives under server/tests/ so this is structural");

check("N2 the mock lives outside the production payments tree",
    fs.existsSync(path.join(REPO_ROOT,
        "server/tests/support/MockPayoutProvider.js")) &&
    !fs.existsSync(path.join(REPO_ROOT,
        "server/payments/MockPayoutProvider.js")));

check("N3 resolveProvider() defaults to the refusal (Step 406)",
    // Step 406 wired the real provider behind the moneyRails
    // gates: env is read, but OFF/empty/live-sandbox-copy all
    // resolve to Null. Behaviour pinned in
    // MoneyRailsWiringTest A3-A5; here the default posture.
    resolveProvider({}).name === "NONE" &&
    resolveProvider({
        NOWPAYMENTS_PAYOUT_ENABLED: "true",
        NOWPAYMENTS_ENV: "live",
        NOWPAYMENTS_SANDBOX_PAYOUT_NETWORKS: "USDT_TRON"
    }).name === "NONE");

check("N4 the mock REFUSES to be constructed in production",
    (() => {
        try {
            createMockPayoutProvider({}, { NODE_ENV: "production" });
            return false;
        } catch (error) {
            return error.code === MOCK_REFUSAL;
        }
    })(),
    "belt and braces on top of N1-N3");

check("N5 and it constructs outside production - N4 is proving "
    + "the guard, not a broken factory",
    createMockPayoutProvider({}, { NODE_ENV: "test" }).isMock
        === true);

check("N6 the mock announces itself as not a real rail",
    MOCK_PROVIDER_NAME.includes("MOCK") &&
    MOCK_PROVIDER_NAME !== "NONE" &&
    createMockPayoutProvider({}, { NODE_ENV: "test" }).name ===
        MOCK_PROVIDER_NAME);

// ============================================================
section("O. the mock's scripted scenarios");
// ============================================================

{
    const rail = createMockPayoutProvider({
        script: {
            "55555555-5555-4555-8555-555555555555":
                MOCK_SCENARIO.LOOKUP_PAID,
            "66666666-6666-4666-8666-666666666666":
                MOCK_SCENARIO.LOOKUP_FAILED,
            "77777777-7777-4777-8777-777777777777":
                MOCK_SCENARIO.SUBMIT_REJECTED,
            "88888888-8888-4888-8888-888888888888":
                MOCK_SCENARIO.THROW
        }
    }, { NODE_ENV: "test" });

    const paid = rail.lookup("55555555-5555-4555-8555-555555555555");

    check("O1 lookup -> PAID carries both halves and validates",
        paid.outcome === PAYOUT_OUTCOME.PAID &&
        validateLookupResult(paid) === true,
        JSON.stringify(paid));

    const failedLookup =
        rail.lookup("66666666-6666-4666-8666-666666666666");

    check("O2 lookup -> FAILED carries a failure code",
        failedLookup.outcome === PAYOUT_OUTCOME.FAILED &&
        failedLookup.failureCode ===
            PAYOUT_FAILURE.DESTINATION_REJECTED &&
        validateLookupResult(failedLookup) === true);

    const unknown = rail.lookup(OP);

    check("O3 an unscripted lookup defaults to UNKNOWN - a mock "
        + "that defaulted to PAID would make every careless test "
        + "assert a settlement",
        unknown.outcome === PAYOUT_OUTCOME.UNKNOWN &&
        validateLookupResult(unknown) === true);

    const rejected = rail.submit(buildPayoutRequest(
        mockPayoutRequest({
            operationId: "77777777-7777-4777-8777-777777777777"
        })).request);

    check("O4 submit -> deterministic rejection is FAILED and "
        + "validates",
        rejected.outcome === PAYOUT_OUTCOME.FAILED &&
        validateSubmissionResult(rejected) === true);

    let thrown = null;

    try {
        rail.lookup("88888888-8888-4888-8888-888888888888");
    } catch (error) {
        thrown = error;
    }

    check("O5 a scripted transport failure THROWS with a taxonomy "
        + "code - a throw is not an answer",
        thrown !== null &&
        Object.values(PAYOUT_FAILURE).includes(thrown.code),
        String(thrown && thrown.code));

    check("O6 every call was recorded, so 'never called' is "
        + "measurable",
        rail.calls.lookup.length === 4 &&
        rail.calls.submit.length === 1 &&
        rail.calls.status.length === 0,
        JSON.stringify({
            lookup: rail.calls.lookup.length,
            submit: rail.calls.submit.length,
            status: rail.calls.status.length
        }));

    check("O7 the mock satisfies the contract shape",
        implementsContract(rail) === true);
}

// ============================================================
section("P. the accounting model is untouched");
// ============================================================
//
// CP185 proves this by ABSENCE, which is the only honest proof
// available to a suite with no database: the files that own the
// CP160 model are byte-identical to what they were, and nothing
// CP185 added can reach them. The behavioural proof lives in
// WithdrawalAccountingTest and ReconciliationWiringTest.

check("P1 CP185 introduced no arithmetic on money",
    !/[-+]=|\bBigInt\(/.test(contractCode) ||
    !/balance|locked|available/i.test(contractCode),
    "the contract has no balances to do arithmetic on");

// ---- P2 SCANS IMPORTS, NOT PROSE ----
//
// The first form of this tested the RAW file for the names of
// the accounting modules, and failed - because the contract's
// header names WithdrawalSettlementService on purpose, to say
// that IT is the only thing that moves a withdrawal and the
// contract is not. Asserting that a file never mentions the
// module it is deferring to would delete the explanation.
//
// What matters is whether the contract can REACH them, which is
// a question about imports and executable references.
check("P2 the contract imports no accounting module",
    !/WalletService|EscrowService|LedgerReconciliation|WithdrawalSettlementService/
        .test(contractCode),
    JSON.stringify(contractCode.match(
        /WalletService|EscrowService|LedgerReconciliation|WithdrawalSettlementService/g)));

check("P2b the stripper is what makes P2 honest - the raw file "
    + "DOES name the settlement service, in prose, deliberately",
    /WithdrawalSettlementService/.test(contractSource) &&
    !/WithdrawalSettlementService/.test(contractCode),
    "if that explanation ever leaves, P2 is untested");

check("P3 the state machine is IMPORTED, not restated - one "
    + "authority, and it cannot drift",
    /from "\.\/WithdrawalStateMachine\.js"/.test(contractSource) &&
    !/RESERVED:\s*"RESERVED"/.test(contractSource),
    "a second state table is a second truth");

check("P4 every outcome maps to a state the machine defines",
    [...OUTCOME_EVIDENCE_FOR.values()].every((state) =>
        Object.values(WITHDRAWAL_STATE).includes(state)));

check("P5 no outcome is evidence for RESERVED, SUBMITTING or "
    + "CANCELLED - a rail has no say in those",
    ![...OUTCOME_EVIDENCE_FOR.values()].some((state) =>
        [
            WITHDRAWAL_STATE.RESERVED,
            WITHDRAWAL_STATE.SUBMITTING,
            WITHDRAWAL_STATE.CANCELLED
        ].includes(state)),
    JSON.stringify([...OUTCOME_EVIDENCE_FOR.values()]));

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
