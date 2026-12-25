// ============================================================
// PAYOUT FOUNDATION - CP180.1
// ============================================================
//
// The two pure halves of the payout architecture: the transition
// table and the rail boundary. Neither reaches a database, so
// this suite needs none and runs everywhere.
//
// That is the point of testing them here rather than folding them
// into a PostgreSQL suite. A state machine is a claim about which
// moves are impossible, and the impossible ones cannot be
// demonstrated by writing rows - only by asking. Every refusal
// below is an assertion that money CANNOT take a particular path,
// and each one would still hold on an empty database.
//
// ---- WHAT THIS SUITE DELIBERATELY DOES NOT COVER ----
// Balance movement, ledger rows and row locking. CP180.1 adds
// none of those; section H states that as an assertion rather
// than leaving it to be inferred.
//
// Run: node server/tests/PayoutFoundationTest.js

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

// CP534X.31: SEVER THE APPLICATION DATABASE FIRST. This suite reaches
// server/config/database.js (through the modules it imports) and creates
// no scratch database, so its application pool was built from .env's
// DB_* - which the runner hands every suite. No current path queries it;
// severed, a future one fails locally instead of reaching that server.
import "./support/severApplicationDatabase.js";

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const read = (relative) =>
    fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");

const executable = (source) => source
    .replace(/\/\*[\s\S]*?\*\//g, "\n")
    .split("\n")
    .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
    .join("\n");

const {
    WITHDRAWAL_STATE,
    WITHDRAWAL_STATES,
    TERMINAL_WITHDRAWAL_STATES,
    HOLDING_WITHDRAWAL_STATES,
    TRANSITION_ACTOR,
    TRANSITION_ERROR,
    checkTransition,
    canTransition,
    assertTransition,
    isTerminal,
    isClientSelectable,
    nextStates
} = await import("../payments/WithdrawalStateMachine.js");

const {
    PAYOUT_ERROR,
    NullPayoutProvider,
    resolveProvider,
    isSendAvailable
} = await import("../payments/payoutProvider.js");

const { WITHDRAWAL_SEND_IMPLEMENTED } =
    await import("../config/payments.js");

const S = WITHDRAWAL_STATE;

const move = (from, to, extra = {}) =>
    checkTransition({ from, to, ...extra });

console.log("\nPAYOUT FOUNDATION\n");

// ============================================================
section("A. the states are exactly the seven");
// ============================================================

check("A1 every required state exists and no other",
    JSON.stringify([...WITHDRAWAL_STATES].sort()) ===
        JSON.stringify([
            "CANCELLED", "FAILED", "PAID", "RESERVED",
            "REVIEW_REQUIRED", "SUBMITTED", "SUBMITTING"
        ]),
    JSON.stringify(WITHDRAWAL_STATES));

check("A2 the terminal set is PAID, FAILED, CANCELLED",
    JSON.stringify([...TERMINAL_WITHDRAWAL_STATES].sort()) ===
        JSON.stringify(["CANCELLED", "FAILED", "PAID"]),
    JSON.stringify(TERMINAL_WITHDRAWAL_STATES));

check("A3 the holding set is the four that keep funds locked",
    JSON.stringify([...HOLDING_WITHDRAWAL_STATES].sort()) ===
        JSON.stringify([
            "RESERVED", "REVIEW_REQUIRED", "SUBMITTED", "SUBMITTING"
        ]),
    JSON.stringify(HOLDING_WITHDRAWAL_STATES));

check("A4 holding and terminal do not overlap - a row cannot "
    + "both hold funds and be finished with them",
    HOLDING_WITHDRAWAL_STATES.every((s) => !isTerminal(s)));

// ---- A5: AGREEMENT WITH THE SHIPPED RECONCILER ----
//
// LedgerReconciliation:359 sums the locked side over exactly
// these four. If this module and that query ever disagreed, every
// wallet holding a withdrawal in the forgotten state would be
// reported as a LOCKED_MISMATCH - the false positive CP159 spent
// a checkpoint removing. Asserted against the constant the
// service already exports rather than restating the list.
{
    const { WITHDRAWAL_HOLDING_STATES, WITHDRAWAL_TERMINAL_STATES } =
        await import("../payments/WithdrawalService.js");

    check("A5 the holding set matches WithdrawalService exactly",
        JSON.stringify([...HOLDING_WITHDRAWAL_STATES].sort()) ===
            JSON.stringify([...WITHDRAWAL_HOLDING_STATES].sort()),
        `${JSON.stringify(HOLDING_WITHDRAWAL_STATES)} vs `
        + `${JSON.stringify(WITHDRAWAL_HOLDING_STATES)}`);

    check("A5b and the terminal set does too",
        JSON.stringify([...TERMINAL_WITHDRAWAL_STATES].sort()) ===
            JSON.stringify([...WITHDRAWAL_TERMINAL_STATES].sort()),
        `${JSON.stringify(TERMINAL_WITHDRAWAL_STATES)} vs `
        + `${JSON.stringify(WITHDRAWAL_TERMINAL_STATES)}`);

    check("A5c the reconciler's locked-side query uses that same "
        + "set - the sets are not merely equal to each other",
        HOLDING_WITHDRAWAL_STATES.every((s) =>
            new RegExp(`'${s}'`).test(
                read("server/wallet/LedgerReconciliation.js"))),
        "a state missing there is a silent LOCKED_MISMATCH");
}

// ============================================================
section("B. the legal path, and only it");
// ============================================================

const EVIDENCE = { provider: "NONE", providerTxId: "0xdeadbeef" };

check("B1 RESERVED -> SUBMITTING",
    canTransition({ from: S.RESERVED, to: S.SUBMITTING }));

check("B2 SUBMITTING -> SUBMITTED",
    canTransition({ from: S.SUBMITTING, to: S.SUBMITTED }));

check("B3 SUBMITTED -> PAID, with provider evidence",
    canTransition({
        from: S.SUBMITTED, to: S.PAID, evidence: EVIDENCE }));

check("B4 RESERVED -> CANCELLED, by the owner",
    canTransition({
        from: S.RESERVED, to: S.CANCELLED,
        actor: TRANSITION_ACTOR.OWNER }));

check("B5 the failure and review paths exist",
    canTransition({ from: S.SUBMITTING, to: S.FAILED }) &&
    canTransition({ from: S.SUBMITTING, to: S.REVIEW_REQUIRED }) &&
    canTransition({ from: S.SUBMITTED, to: S.FAILED }) &&
    canTransition({ from: S.SUBMITTED, to: S.REVIEW_REQUIRED }));

check("B6 REVIEW_REQUIRED resolves both ways, by an operator",
    canTransition({
        from: S.REVIEW_REQUIRED, to: S.PAID,
        actor: TRANSITION_ACTOR.OPERATOR,
        evidence: { ...EVIDENCE, operatorId: "op-1" } }) &&
    canTransition({
        from: S.REVIEW_REQUIRED, to: S.FAILED,
        actor: TRANSITION_ACTOR.OPERATOR,
        evidence: { operatorId: "op-1" } }));

// ---- B7: THE CP167 HAZARD, ASKED DIRECTLY ----
//
// `TABLE[key] || FALLBACK` returns a function for these five,
// because Object.freeze does not detach Object.prototype. A state
// machine that inherited a truthy value for "constructor" would
// answer that an inherited property may become PAID.
check("B7 inherited property names are not states",
    ["toString", "constructor", "valueOf", "__proto__",
        "hasOwnProperty"].every((key) =>
        nextStates(key).length === 0 &&
        !canTransition({ from: key, to: S.PAID }) &&
        !canTransition({ from: S.RESERVED, to: key })),
    "CP167: Object.freeze does not detach Object.prototype");

// ============================================================
section("C. the illegal moves, one by one");
// ============================================================

const ILLEGAL = [
    [S.RESERVED, S.PAID, "would pay without ever submitting"],
    [S.RESERVED, S.SUBMITTED, "would skip the pre-call commit"],
    [S.RESERVED, S.FAILED, "nothing was attempted to fail"],
    [S.RESERVED, S.REVIEW_REQUIRED, "nothing is unknown yet"],
    [S.SUBMITTING, S.CANCELLED, "012 s10: a CANCELLED row can "
        + "never have reached a rail"],
    [S.SUBMITTED, S.CANCELLED, "same"],
    [S.SUBMITTED, S.SUBMITTING, "no way back to a claim"],
    [S.REVIEW_REQUIRED, S.CANCELLED, "funds must stay locked"],
    [S.REVIEW_REQUIRED, S.SUBMITTING, "no blind resubmission"],
    [S.SUBMITTING, S.PAID, "acceptance is not confirmation"]
];

for (const [from, to, why] of ILLEGAL) {
    check(`C1 ${from} -> ${to} is refused - ${why}`,
        !canTransition({
            from, to,
            actor: TRANSITION_ACTOR.OPERATOR,
            evidence: { ...EVIDENCE, operatorId: "op-1" } }),
        "refused even with every credential supplied");
}

// ---- terminal states are sealed ----
for (const from of TERMINAL_WITHDRAWAL_STATES) {

    check(`C2 ${from} is terminal - NOTHING follows it`,
        WITHDRAWAL_STATES.every((to) =>
            !canTransition({
                from, to,
                actor: TRANSITION_ACTOR.OPERATOR,
                evidence: { ...EVIDENCE, operatorId: "op-1" } })) &&
        nextStates(from).length === 0,
        JSON.stringify(nextStates(from)));

}

check("C3 FAILED -> PAID is refused for the terminal reason, not "
    + "a missing-evidence one",
    move(S.FAILED, S.PAID, {
        evidence: EVIDENCE }).reason ===
        TRANSITION_ERROR.TERMINAL_STATE,
    "012 s11 returned the funds on FAILED; paying would create "
    + "money");

check("C4 an unknown state is refused as unknown",
    move("SENT", S.PAID).reason ===
        TRANSITION_ERROR.UNKNOWN_STATE &&
    move(S.RESERVED, "").reason ===
        TRANSITION_ERROR.UNKNOWN_STATE);

check("C5 a non-string never transitions",
    !canTransition({ from: null, to: S.PAID }) &&
    !canTransition({ from: S.RESERVED, to: undefined }) &&
    !canTransition({ from: 1, to: 2 }) &&
    !canTransition(undefined));

// ============================================================
section("D. authority and evidence");
// ============================================================

check("D1 -> PAID without provider identity is refused",
    move(S.SUBMITTED, S.PAID).reason ===
        TRANSITION_ERROR.PROVIDER_EVIDENCE_REQUIRED);

check("D2 a provider name alone is not enough",
    move(S.SUBMITTED, S.PAID,
        { evidence: { provider: "NONE" } }).reason ===
        TRANSITION_ERROR.PROVIDER_EVIDENCE_REQUIRED);

check("D3 nor is a transaction id alone",
    move(S.SUBMITTED, S.PAID,
        { evidence: { providerTxId: "0xabc" } }).reason ===
        TRANSITION_ERROR.PROVIDER_EVIDENCE_REQUIRED);

check("D4 blank strings are not evidence",
    move(S.SUBMITTED, S.PAID, {
        evidence: { provider: "  ", providerTxId: "  " } }).reason
        === TRANSITION_ERROR.PROVIDER_EVIDENCE_REQUIRED);

check("D5 the owner may not submit, pay, fail or review",
    [S.SUBMITTING, S.PAID, S.FAILED, S.REVIEW_REQUIRED]
        .every((to) => !canTransition({
            from: S.RESERVED, to,
            actor: TRANSITION_ACTOR.OWNER,
            evidence: EVIDENCE })),
    "the owner's only move is giving their own money back");

check("D6 a worker may not resolve a review - that needs a human",
    move(S.REVIEW_REQUIRED, S.FAILED, {
        actor: TRANSITION_ACTOR.WORKER,
        evidence: { operatorId: "op-1" } }).reason ===
        TRANSITION_ERROR.WRONG_ACTOR);

check("D7 an operator resolving a review must identify themselves",
    move(S.REVIEW_REQUIRED, S.FAILED, {
        actor: TRANSITION_ACTOR.OPERATOR }).reason ===
        TRANSITION_ERROR.REVIEW_AUTHORITY_REQUIRED);

check("D8 a worker may not cancel - that is the owner's move",
    move(S.RESERVED, S.CANCELLED, {
        actor: TRANSITION_ACTOR.WORKER }).reason ===
        TRANSITION_ERROR.WRONG_ACTOR);

// ---- D9: WHAT A REQUEST BODY MAY NAME ----
check("D9 CANCELLED is the ONLY target a client may name",
    isClientSelectable(S.CANCELLED) === true &&
    [S.RESERVED, S.SUBMITTING, S.SUBMITTED, S.PAID, S.FAILED,
        S.REVIEW_REQUIRED].every((s) =>
        isClientSelectable(s) === false),
    "the five that decide whether money left are unnameable");

check("D10 assertTransition throws with the stable code",
    (() => {
        try {
            assertTransition({ from: S.PAID, to: S.FAILED });
            return false;
        } catch (error) {
            return error.code === TRANSITION_ERROR.TERMINAL_STATE;
        }
    })());

check("D11 and returns quietly when the move is legal",
    assertTransition({
        from: S.RESERVED, to: S.SUBMITTING }).allowed === true);

// ============================================================
section("E. the rail refuses everything");
// ============================================================

check("E1 the send capability is true - carried by the operator review rail, not by a provider",
    WITHDRAWAL_SEND_IMPLEMENTED === true,
    "WithdrawalReviewService is the subsystem that completes a reservation");

check("E2 resolveProvider returns the refusal",
    resolveProvider() === NullPayoutProvider &&
    resolveProvider().implemented === false &&
    resolveProvider().name === "NONE");

check("E3 it takes no argument that could select another rail",
    resolveProvider.length === 0,
    "a parameter is how an environment value gets a vote");

check("E4 isSendAvailable is false",
    isSendAvailable() === false);

for (const [method, args] of [
    ["submit", [{ operationId: "x", amount: 1, currency: "USDT",
        destination: {} }]],
    ["lookup", ["x"]],
    ["status", ["NONE", "0xabc"]]
]) {

    check(`E5 ${method}() throws the stable code`,
        (() => {
            try {
                NullPayoutProvider[method](...args);
                return false;
            } catch (error) {
                return error.code === PAYOUT_ERROR.NOT_IMPLEMENTED
                    && error.operation === method;
            }
        })(),
        "a stub that returned success would be the most dangerous "
        + "object in the repository");

}

check("E6 the refusal never returns a value - there is no path "
    + "where a caller receives a fabricated receipt",
    ["submit", "lookup", "status"].every((m) => {
        try {
            NullPayoutProvider[m]();
            return false;
        } catch {
            return true;
        }
    }));

check("E7 the rail object is frozen",
    Object.isFrozen(NullPayoutProvider) &&
    (() => {
        try {
            NullPayoutProvider.submit = () => ({ ok: true });
        } catch {
            // strict mode throws; either way it must not take
        }
        return typeof NullPayoutProvider.submit === "function" &&
            (() => {
                try {
                    NullPayoutProvider.submit();
                    return false;
                } catch {
                    return true;
                }
            })();
    })(),
    "a swappable method is a registry with extra steps");

// ============================================================
section("F. the rail boundary contacts nothing");
// ============================================================

{
    const provider = executable(
        read("server/payments/payoutProvider.js"));

    const machine = executable(
        read("server/payments/WithdrawalStateMachine.js"));

    check("F0 the extraction is not vacuous",
        /resolveProvider/.test(provider) &&
        /checkTransition/.test(machine) &&
        !/CP180/.test(provider),
        "comments must have been stripped");

    check("F1 no network call of any kind",
        !/fetch\(|axios|http\.request|https\.request|WebSocket|net\./
            .test(provider) &&
        !/fetch\(|axios|http\.request|https\.request/.test(machine));

    check("F2 no rail is named",
        !/stripe|coinbase|paypal|binance|tron|circle/i
            .test(provider + machine));

    check("F3 no credential value is read by the boundary (Step 406)",
        // Step 406: env is read for the enable flag/mode via
        // config/moneyRails.js, but no credential/key/secret
        // VALUE is read in this boundary - the provider
        // module reads its own credentials at call time.
        !/apiKey|api_key|privateKey|mnemonic|seed|NOWPAYMENTS_API_KEY|NOWPAYMENTS_PAYOUT_PASSWORD/i
            .test(provider + machine),
        "the boundary reads posture, never a secret");

    check("F4 rail selection is one gated branch, no registry (Step 406)",
        /payoutRailEnabled/.test(provider) &&
        /NullPayoutProvider/.test(provider) &&
        !/registry|REGISTRY|providers\[|PROVIDERS\[/.test(provider),
        "a registry makes 'which rail is live' a deployment detail");

    check("F5 the state machine reaches no database",
        !/config\/database|pool|Pool|client\.query|db\.query/
            .test(machine),
        "the transition table must be answerable without a row");

    check("F6 neither module writes a balance or a ledger row",
        !/INSERT\s+INTO|UPDATE\s+\w+\s+SET|available_balance|locked_balance|wallet_transactions/i
            .test(provider + machine),
        "CP180.1 moves no money");

    // Non-vacuity: F1-F6 would pass against an empty string.
    check("F7 the scanners would catch a violation",
        /fetch\(/.test(`${provider}\nawait fetch(url);`) &&
        /process\.env/.test(`${provider}\nprocess.env.RAIL;`) &&
        /INSERT\s+INTO/i.test(`${machine}\nINSERT INTO wallets`));
}

// ============================================================
section("G. operation identity stays what 012 made it");
// ============================================================
//
// CP180-C asked for one immutable internal payout identity.
// Migration 012 section 6 already settled it: withdrawals.id is a
// server-generated UUID, unique by primary key, one per
// withdrawal forever, and adding a second column that must always
// equal it would be a consistency bug waiting for the one code
// path that forgets. CP180.1 therefore adds NO identifier - and
// these assertions are what make that a decision rather than an
// omission.

{
    const migration =
        read("database/migrations/012_withdrawal_payout.sql");

    const eleven = read("database/migrations/011_withdrawals.sql");

    check("G1 withdrawals.id is server-generated and unique",
        /id UUID NOT NULL DEFAULT gen_random_uuid\(\)[\s\S]{0,40}PRIMARY KEY/
            .test(eleven),
        "the identity is a primary key with a database default");

    // The phrase this looks for is wrapped across two comment
    // lines in the migration, so the SQL comment markers and the
    // line breaks are flattened before matching. Searching the
    // raw text for "operation identity" finds nothing and says
    // the migration forgot to record the decision, which would be
    // this assertion lying about the file rather than reading it.
    const prose = migration
        .split("\n")
        .map((line) => line.replace(/^\s*--\s?/, ""))
        .join(" ")
        .replace(/\s+/g, " ");

    check("G2 012 records it as the rail's idempotency identity",
        /withdrawals\.id[\s\S]{0,200}provider operation identity/i
            .test(prose) &&
        /one withdrawal, one payout operation, forever/i
            .test(prose),
        prose.slice(prose.indexOf("withdrawals.id"), 260));

    // ---- SCANNED ACROSS EVERY MIGRATION AFTER 012 ----
    //
    // This used to name 013 explicitly, which meant CP182a's 014
    // would have been invisible to it - and so would every
    // migration after that, each one silently outside the claim.
    // The claim is about the TABLE, not about two files, so the
    // scan now walks whatever is on disk beyond 012.
    const AFTER_012 = fs
        .readdirSync(path.join(REPO_ROOT, "database/migrations"))
        .filter((name) => name.endsWith(".sql") && name > "012_z")
        .sort();

    check("G3 no second operation-id column was ever added, in " +
        `012 or in any of the ${AFTER_012.length} migrations after it`,
        !/ADD COLUMN IF NOT EXISTS\s+(provider_idempotency_key|operation_id|payout_id)/i
            .test(migration) &&
        AFTER_012.every((name) =>
            !/ADD COLUMN IF NOT EXISTS\s+(provider_idempotency_key|operation_id|payout_id)/i
                .test(read(`database/migrations/${name}`))),
        `one withdrawal, one operation, forever - scanned ` +
        JSON.stringify(AFTER_012));

    check("G3b the G3 sweep is not vacuous - it found the " +
        "migrations, and would catch an added identity column",
        AFTER_012.includes("013_withdrawal_destinations.sql") &&
        AFTER_012.includes(
            "014_cancelled_withdrawal_destination.sql") &&
        /ADD COLUMN IF NOT EXISTS\s+(provider_idempotency_key|operation_id|payout_id)/i
            .test(read("database/migrations/" +
                "014_cancelled_withdrawal_destination.sql") +
                "\nADD COLUMN IF NOT EXISTS operation_id UUID;"),
        JSON.stringify(AFTER_012));

    check("G4 provider_tx_id remains a SEPARATE identity",
        /ADD COLUMN IF NOT EXISTS provider_tx_id/.test(migration) &&
        /idx_withdrawals_provider_tx/.test(migration),
        "ours exists from the first moment; theirs may not exist "
        + "yet - that is what SUBMITTING means");

    check("G5 the rail interface takes operationId, not a "
        + "client-supplied identity",
        /submit\(\{[\s\S]{0,200}operationId/
            .test(read("server/payments/payoutProvider.js")));
}

// ============================================================
section("H. CP180.1 added no money movement");
// ============================================================
//
// Stated as an assertion because "we did not add a debit" is
// exactly the kind of claim that decays. These scan the two files
// this checkpoint introduced into the payment layer.

{
    const added = [
        "server/payments/payoutProvider.js",
        "server/payments/WithdrawalStateMachine.js"
    ];

    check("H1 neither new module imports a wallet or escrow "
        + "service",
        added.every((f) =>
            !/WalletService|EscrowService/.test(executable(read(f)))),
        "the canonical ledger writer remains WalletService");

    check("H2 neither writes wallet_transactions",
        added.every((f) =>
            !/wallet_transactions/i.test(executable(read(f)))));

    check("H3 neither touches a balance column",
        added.every((f) =>
            !/available_balance|locked_balance/i
                .test(executable(read(f)))));

    check("H4 WithdrawalService still writes no ledger row - "
        + "CP180.1 did not change it",
        !/INSERT\s+INTO\s+wallet_transactions/i.test(
            read("server/payments/WithdrawalService.js")));

    check("H5 the CP179 gate is still in the service, untouched",
        /describeWithdrawalPosture\s*\(/.test(
            read("server/payments/WithdrawalService.js")) &&
        /WITHDRAWALS_UNAVAILABLE/.test(
            read("server/payments/WithdrawalService.js")));

    check("H6 and still on the creation route",
        /router\.post\(\s*"\/withdrawals",\s*authenticate\s*,\s*requireSendCapability/
            .test(executable(
                read("server/routes/withdrawals.routes.js"))));
}

// ============================================================
section("I. destinations: the pure half");
// ============================================================
//
// Ownership over real rows, the partial unique index and the
// foreign key need PostgreSQL and are not asserted here. What IS
// asserted here is everything that can be decided without one:
// validation, asset and network matching, and - the assertion
// Phase 2 exists for - that no production statement anywhere
// updates an address, a network or an asset.

{
    const {
        SUPPORTED_ASSET,
        DESTINATION_ERROR,
        validateDestination,
        checkDestinationMatches
    } = await import("../payments/WithdrawalDestinationService.js");

    // ---- CP228 NARROWED I1, AND DID NOT LOOSEN IT ----
    //
    // This used to read
    //
    //     validateDestination({ network: "X", address: "a" })
    //         .value.asset === "USDT"
    //
    // which asserted the asset default by relying on a call that
    // SUCCEEDED with the network "X". That was true under
    // CP180.1, which deliberately accepted any bounded string as
    // a network, and it is exactly what CP228 closed: "X" is not
    // a canonical network and no longer validates.
    //
    // The property being tested is the ASSET rule, not the
    // network one, so it is now asserted where it still lives -
    // at the asset rung, which is evaluated before the network
    // rung. A defaulted asset gets PAST it; a named non-USDT one
    // does not.
    check("I1 USDT is the only asset, and the default - a "
        + "defaulted asset passes the asset rung and is refused "
        + "later, by the NETWORK rung",
        SUPPORTED_ASSET === "USDT" &&
        validateDestination({ network: "X", address: "a" })
            .reason === DESTINATION_ERROR.INVALID_NETWORK,
        "GDD section 24, and the CHECK on four money tables");

    check("I1b and the asset rung is reached FIRST - a bad asset "
        + "is reported as such even with a bad network",
        validateDestination({
            network: "X", address: "a", asset: "BTC"
        }).reason === DESTINATION_ERROR.UNSUPPORTED_ASSET);

    check("I2 a named non-USDT asset is refused, never corrected",
        validateDestination({
            network: "X", address: "a", asset: "BTC" }).reason ===
            DESTINATION_ERROR.UNSUPPORTED_ASSET);

    check("I3 a blank or missing network is refused",
        validateDestination({ address: "a" }).reason ===
            DESTINATION_ERROR.INVALID_NETWORK &&
        validateDestination({ network: "   ", address: "a" })
            .reason === DESTINATION_ERROR.INVALID_NETWORK);

    check("I4 a blank or missing address is refused",
        validateDestination({ network: "X" }).reason ===
            DESTINATION_ERROR.INVALID_ADDRESS &&
        validateDestination({ network: "X", address: "  " })
            .reason === DESTINATION_ERROR.INVALID_ADDRESS);

    check("I5 both fields are bounded, matching migration 013",
        validateDestination({
            network: "X".repeat(31), address: "a" }).reason ===
            DESTINATION_ERROR.INVALID_NETWORK &&
        validateDestination({
            network: "X", address: "a".repeat(129) }).reason ===
            DESTINATION_ERROR.INVALID_ADDRESS,
        "an unbounded caller-supplied string in a money table");

    check("I6 a non-object is refused rather than dereferenced",
        [null, undefined, "x", 1, []].every((bad) =>
            validateDestination(bad).valid === false));

    // ---- matching ----
    const dest = { asset: "USDT", network: "CHAIN_A" };

    check("I7 a matching asset and network is usable",
        checkDestinationMatches(dest,
            { currency: "USDT", network: "CHAIN_A" }).ok === true);

    check("I8 the wrong chain is refused - the right address on "
        + "the wrong chain is money sent nowhere recoverable",
        checkDestinationMatches(dest,
            { currency: "USDT", network: "CHAIN_B" }).reason ===
            DESTINATION_ERROR.NETWORK_MISMATCH);

    check("I9 a mismatched asset is refused",
        checkDestinationMatches({ asset: "BTC", network: "CHAIN_A" },
            { currency: "USDT" }).reason ===
            DESTINATION_ERROR.ASSET_MISMATCH);

    check("I10 a missing destination is refused, not defaulted",
        checkDestinationMatches(null).reason ===
            DESTINATION_ERROR.DESTINATION_NOT_FOUND &&
        checkDestinationMatches(undefined).ok === false);

    // ---- I11: THE IMMUTABILITY SCANNER ----
    //
    // Phase 2 requires this and requires it not to be satisfied
    // by a comment. 002:75-79 records that this database has no
    // triggers, so immutability rests on there being no writer -
    // and an absence nothing verifies is a wish.
    //
    // Scans the whole production tree, comments stripped, for any
    // UPDATE of withdrawal_destinations that assigns address,
    // network or asset. archived_at is the one legal assignment.
    const roots = ["server", "src", "shared", "scripts", "database"];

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

            if (/\.(js|mjs|sql)$/.test(entry.name)) {
                files.push(relative);
            }

        }

    };

    for (const root of roots) {
        walk(root);
    }

    const updateBlocks = (source) =>
        [...source.matchAll(
            /UPDATE\s+withdrawal_destinations[\s\S]{0,400}?(?:RETURNING|WHERE)/gi)]
            .map((m) => m[0]);

    const offenders = [];

    for (const file of files) {

        const source = /\.sql$/.test(file)
            ? read(file)
            : executable(read(file));

        for (const block of updateBlocks(source)) {

            if (/\b(address|network|asset)\s*=/i.test(block)) {
                offenders.push(file);
            }

        }

    }

    check("I11 NO production statement updates address, network "
        + "or asset",
        offenders.length === 0,
        JSON.stringify([...new Set(offenders)]));

    check("I12 the only UPDATE of the table sets archived_at",
        (() => {
            const blocks = files.flatMap((file) =>
                updateBlocks(/\.sql$/.test(file)
                    ? read(file)
                    : executable(read(file))));

            return blocks.length === 1 &&
                /archived_at\s*=/i.test(blocks[0]);
        })(),
        "archive is the only lifecycle operation");

    // Non-vacuity: I11 and I12 would both pass if the scanner
    // never matched anything at all.
    check("I13 the scanner would catch an address rewrite",
        updateBlocks(
            "UPDATE withdrawal_destinations SET address = $1 WHERE")
            .length === 1 &&
        /\b(address|network|asset)\s*=/i.test(updateBlocks(
            "UPDATE withdrawal_destinations SET address = $1 WHERE"
        )[0]) &&
        files.length > 50,
        `${files.length} production files scanned`);

    check("I14 the service reaches no wallet, ledger or escrow",
        !/WalletService|EscrowService|wallet_transactions|available_balance|locked_balance/i
            .test(executable(read(
                "server/payments/WithdrawalDestinationService.js"))),
        "a destination says WHERE, never how much");
}

// ============================================================
section("J. CP180.2 accounting: the static safety scan");
// ============================================================
//
// The behaviour of the two new primitives needs PostgreSQL and is
// covered by WithdrawalAccountingTest. What is asserted HERE is
// everything decidable from source: that no client path can
// supply an amount, an owner, a PAID status or rail evidence,
// that the ledger row is written in exactly one place, and that
// the PAID path does not touch available.

{
    const wallet = executable(read("server/services/WalletService.js"));

    const settlement = executable(
        read("server/wallet/WithdrawalSettlementService.js"));

    check("J0 the extraction is not vacuous",
        /settlePaidWithdrawal/.test(wallet) &&
        /transitionWithdrawal/.test(settlement) &&
        !/CP180\.2/.test(settlement),
        "comments must have been stripped");

    // ---- THE ACCOUNTING CLAIM THAT MATTERS MOST ----
    //
    // The PAID path must not subtract from available a second
    // time. Sliced from its own declaration to the next method so
    // the scan reads settlePaidWithdrawal and not the release
    // below it, whose available_balance = available_balance + $2
    // is correct and would otherwise satisfy the search.
    const settleStart = wallet.indexOf(
        "static async settlePaidWithdrawal");

    const releaseStart = wallet.indexOf(
        "static async releaseLockedWithdrawal");

    const settleBody = wallet.slice(settleStart, releaseStart);
    const releaseBody = wallet.slice(releaseStart);

    check("J1 the two bodies were found and are disjoint",
        settleStart > 0 && releaseStart > settleStart &&
        settleBody.length > 500 && releaseBody.length > 300 &&
        !settleBody.includes("releaseLockedWithdrawal") &&
        !releaseBody.includes("settlePaidWithdrawal"),
        `settle=${settleBody.length} release=${releaseBody.length}`);

    check("J2 PAID never assigns available_balance - the "
        + "reservation already moved it",
        !/available_balance\s*=/.test(settleBody),
        "debiting available at PAID takes it from the user twice");

    check("J3 PAID decrements locked_balance",
        /locked_balance\s*=\s*locked_balance\s*-\s*\$2/
            .test(settleBody));

    check("J4 PAID writes the ledger row with the HEAD as "
        + "balance_before, not the live balance",
        /_ledgerHead\s*\(/.test(settleBody) &&
        /head,\s*\n\s*head\s*-\s*amount/.test(settleBody),
        "the chain breaks if before != the previous row's after");

    check("J5 the row is negative and typed WITHDRAW",
        /-amount/.test(settleBody) &&
        /WITHDRAW_LEDGER_TYPE/.test(settleBody) &&
        /const WITHDRAW_LEDGER_TYPE = "WITHDRAW"/.test(wallet),
        "shared/constants/TransactionType.js:5");

    check("J6 RELEASE moves locked back to available and writes "
        + "NO ledger row",
        /available_balance\s*=\s*available_balance\s*\+\s*\$2/
            .test(releaseBody) &&
        /locked_balance\s*=\s*locked_balance\s*-\s*\$2/
            .test(releaseBody) &&
        !/INSERT\s+INTO/i.test(releaseBody),
        "releasing a reservation moves nothing in or out");

    check("J7 both refuse to run without the caller's client",
        (settleBody.match(/requires the caller's/g) || []).length
            === 1 &&
        (releaseBody.match(/requires the caller's/g) || []).length
            === 1,
        "a standalone call would skip the withdrawal row lock");

    check("J8 both lock the wallet row",
        (settleBody.match(/FOR UPDATE/g) || []).length === 1 &&
        (releaseBody.match(/FOR UPDATE/g) || []).length === 1);

    check("J9 both refuse an unsafe or non-positive amount",
        /Number\.isSafeInteger\(amount\)/.test(settleBody) &&
        /Number\.isSafeInteger\(amount\)/.test(releaseBody) &&
        /amount <= 0/.test(settleBody) &&
        /amount <= 0/.test(releaseBody),
        "money is minor units; 2^53 has already lost precision");

    check("J10 PAID requires BOTH halves of the rail identity",
        /provider/.test(settleBody) &&
        /providerTxId/.test(settleBody) &&
        /Either half alone is/.test(
            read("server/services/WalletService.js")),
        "NULL is never equal to NULL, so the unique index would "
        + "accept two rows carrying (NULL, '0xabc')");

    // ---- THE ORCHESTRATOR'S AUTHORITY ----
    check("J11 amount and owner come from the LOCKED row, never "
        + "from a caller",
        /FROM withdrawals[\s\S]{0,120}FOR UPDATE/.test(settlement) &&
        /Number\(withdrawal\.amount\)/.test(settlement) &&
        /withdrawal\.user_id/.test(settlement),
        "there is no parameter through which an amount is named");

    check("J12 it reads no user id, amount or status from a "
        + "request body",
        !/req\s*\.\s*body|request\s*\.\s*body/.test(settlement),
        "the orchestrator has no HTTP surface at all");

    check("J13 it does not restate the transition table - CP180.1 "
        + "decides legality",
        /checkTransition\s*\(/.test(settlement) &&
        !/RESERVED\s*->|nextStates|TRANSITIONS\s*=/.test(settlement),
        "a second copy of the rules is a second set of rules");

    check("J14 it writes no ledger row of its own",
        !/INSERT\s+INTO\s+wallet_transactions/i.test(settlement),
        "money moves through WalletService only");

    check("J15 the terminal write is guarded on the status it "
        + "read",
        /UPDATE withdrawals[\s\S]{0,400}AND status = \$3/
            .test(settlement),
        "redundant under the lock, and self-describing without it");

    check("J16 REVIEW_REQUIRED performs no accounting",
        /ACCOUNTING = new Map/.test(settlement) &&
        !/REVIEW_REQUIRED,\s*"(SETTLE|RELEASE)"/.test(settlement),
        "funds stay locked precisely because nobody knows");

    check("J17 the accounting map is a Map, not an object - the "
        + "CP167 hazard again",
        /const ACCOUNTING = new Map\(/.test(settlement),
        "a lookup deciding whether to move money must inherit "
        + "nothing");

    // ---- J18: NO ROUTE REACHES IT ----
    //
    // CP180.2 wires no HTTP path to the settlement service at
    // all. A normal authenticated user therefore cannot reach
    // PAID by any request, which is the security property the
    // brief asks for stated as a fact about the router tree
    // rather than as an intention.
    {
        const routes = fs
            .readdirSync(path.join(REPO_ROOT, "server/routes"))
            .filter((name) => name.endsWith(".js"));

        const reaching = routes.filter((name) =>
            /WithdrawalSettlementService|transitionWithdrawal|settlePaidWithdrawal/
                .test(executable(read(`server/routes/${name}`))));

        check("J18 NO route imports or calls the settlement path",
            reaching.length === 0 && routes.length > 5,
            JSON.stringify(reaching));

        check("J19 nor does server.js",
            !/WithdrawalSettlementService|settlePaidWithdrawal/
                .test(executable(read("server/server.js"))),
            "no socket handler can reach PAID either");
    }

    check("J20 the automated rail still refuses - CP180.2 enabled "
        + "no provider payout; only operator review moves money",
        WITHDRAWAL_SEND_IMPLEMENTED === true &&
        resolveProvider().implemented === false);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
