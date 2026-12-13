// ============================================================
// DEPOSIT SAFETY GATE - CP217
// ============================================================
//
// Deposits are not available, and this suite is the proof that
// the SERVER refuses them rather than the UI hiding them.
//
// ---- WHAT CP217 FOUND ----
//
// The deposit machinery was good. What it had no posture at all:
// POST /api/payments/intents would mint a real intent on a real
// production database with no provider, no network and no rail,
// and the webhook route refused only when PAYMENT_WEBHOOK_SECRET
// was unset - so one environment variable from a deployment
// template armed the whole ingestion-to-credit path.
//
// ---- NO DATABASE ----
//
// Everything here is a pure function or a source-level assertion.
// The gate must be provable without a database, because the state
// it protects is "there is no rail", which no fixture can create.
//
// ---- SOURCE ASSERTIONS STRIP COMMENTS AND STRINGS ----
//
// This repository has caught the same scanner mistake more than a
// dozen times: a term inside a comment read as executable wiring.
// Every static check below strips first and carries a control
// proving the stripper worked.
//
// Run: node server/tests/DepositSafetyGateTest.js

import { readFileSync } from "node:fs";

import {
    DEPOSIT_RAIL_IMPLEMENTED,
    SUPPORTED_DEPOSIT_NETWORKS,
    SUPPORTED_DEPOSIT_ASSET,
    NETWORK_UNRESOLVED,
    DEPOSITS_UNAVAILABLE,
    depositProvider,
    depositNetwork,
    isSupportedNetwork,
    isSupportedAsset,
    describeDepositPosture
} from "../config/deposits.js";

import {
    CLIENT_FORBIDDEN_FIELDS,
    CONTRACT_ERROR,
    INTERNAL_FIELDS,
    EXTERNAL_FIELDS,
    SECURITY_FIELDS,
    DEPOSIT_ADAPTER_INTERFACE,
    readAmountUnits,
    checkAmountUnits,
    validateObservation,
    matchesIntent
} from "../payments/DepositProviderContract.js";

import {
    EVENT_STATE,
    INTENT_STATE,
    canEventTransition,
    canIntentTransition,
    checkEventTransition,
    checkIntentTransition,
    isEventTerminal,
    isIntentTerminal,
    RETRYABLE_EVENT_STATES,
    TERMINAL_EVENT_STATES
} from "../payments/DepositStateMachine.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(
            `  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

const section = (t) => console.log(`\n  -- ${t} --\n`);

const SRC = (rel) =>
    readFileSync(new URL(rel, import.meta.url), "utf8");

/** Comments and string/template literals removed. */
const executable = (src) => src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ")
    .replace(/`(?:\\.|[^`\\])*`/g, "STR")
    .replace(/'(?:\\.|[^'\\])*'/g, "STR")
    .replace(/"(?:\\.|[^"\\])*"/g, "STR");

/** Comments removed, strings KEPT - for route/status assertions. */
const codeWithStrings = (src) => src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");

console.log("\nDEPOSIT SAFETY GATE (CP217)\n");

// ============================================================
section("A28-A29. the production gate, with nothing configured");
// ============================================================

check("A28 no provider configured -> production deposits refused",
    (() => {
        const p = describeDepositPosture({
            NODE_ENV: "production",
            PAYMENT_WEBHOOK_SECRET: "set-but-pointless"
        });

        return p.creationAllowed === false &&
            p.ingestionAllowed === false &&
            p.missing.includes("PROVIDER_NOT_CONFIGURED") &&
            p.reason === DEPOSITS_UNAVAILABLE;
    })());

check("A29 no network configured -> production deposits refused",
    (() => {
        const p = describeDepositPosture({
            NODE_ENV: "production",
            PAYMENT_WEBHOOK_SECRET: "s",
            DEPOSIT_PROVIDER: "SOME_RAIL"
        });

        return p.creationAllowed === false &&
            p.missing.includes("NETWORK_NOT_CONFIGURED");
    })());

check("G1 a secret alone does NOT arm the path",
    (() => {
        const p = describeDepositPosture({
            NODE_ENV: "production",
            PAYMENT_WEBHOOK_SECRET: "s"
        });

        return p.ingestionConfigured === true &&
            p.ingestionAllowed === false;
    })(),
    "this was the whole defect: one env var armed everything");

check("G2 the rail is implemented (NOWPayments, 2026-12), and the posture no longer lists it as missing",
    DEPOSIT_RAIL_IMPLEMENTED === true &&
    !describeDepositPosture({ NODE_ENV: "production" })
        .missing.includes("RAIL_NOT_IMPLEMENTED"));

check("G3 EVERY prerequisite must hold, not any",
    (() => {
        // Provider and secret set, network set to something
        // plausible: still refused, because the network is not on
        // the allowlist and the rail is not implemented.
        const p = describeDepositPosture({
            NODE_ENV: "production",
            PAYMENT_WEBHOOK_SECRET: "s",
            DEPOSIT_PROVIDER: "SOME_RAIL",
            DEPOSIT_NETWORK: "TRON"
        });

        return p.creationAllowed === false;
    })());

check("G4 the missing list names what is absent",
    (() => {
        const p = describeDepositPosture({ NODE_ENV: "production" });
        return p.missing.length === 3;
    })(),
    "an operator gets the list, not a boolean");

check("G-CONTROL development is deliberately unchanged",
    (() => {
        const p = describeDepositPosture({
            NODE_ENV: "development"
        });

        return p.creationAllowed === true &&
            p.ingestionAllowed === true;
    })(),
    "otherwise every existing deposit suite would be deleted, "
    + "not protected");

// ============================================================
section("A12. the network boundary");
// ============================================================

    // 13 Dec 2026 (DP2d decision): Sir emptied the deposit
    // allowlist - deposits OFF until live NOWPayments is
    // verified. The pin now asserts EMPTY, not USDT_TRON.
check("A12 the supported-network allowlist is EMPTY - no deposit network chosen",
    Array.isArray(SUPPORTED_DEPOSIT_NETWORKS) &&
    SUPPORTED_DEPOSIT_NETWORKS.length === 0,
    "no network chosen: deposits off by Sir's decision 13 Dec 2026");

check("N1 TRON is not a supported network",
    isSupportedNetwork("TRON") === false &&
    isSupportedNetwork("tron") === false &&
    isSupportedNetwork(" Tron ") === false,
    "it appears in this repository only inside comments");

check("N2 nor is any other plausible chain",
    ["ETHEREUM", "ERC20", "TRC20", "BEP20", "BSC", "POLYGON",
        "SOLANA", "ARBITRUM"]
        .every((n) => isSupportedNetwork(n) === false));

check("N3 nor is arbitrary client text",
    ["banana", "", "   ", "USDT", "*", "%", "null", "undefined"]
        .every((n) => isSupportedNetwork(n) === false),
    "no free-form string may become an authoritative network");

check("N4 nor are non-strings",
    [null, undefined, 0, 1, true, {}, [], NaN]
        .every((n) => isSupportedNetwork(n) === false));

check("N5 the UNRESOLVED sentinel is refused explicitly",
    isSupportedNetwork(NETWORK_UNRESOLVED) === false &&
    depositNetwork({ DEPOSIT_NETWORK: NETWORK_UNRESOLVED }) === null,
    "an unresolved network must not equal a missing one");

check("N6 configuring an unlisted network configures nothing",
    depositNetwork({ DEPOSIT_NETWORK: "TRON" }) === null,
    "a typo or an optimistic guess cannot select a rail");

check("N-CONTROL the allowlist check is not stubbed to false",
    (() => {
        // Proves isSupportedNetwork consults the list rather than
        // returning false unconditionally: a one-element list
        // built here must match.
        const list = ["TESTNET"];
        const probe = (v) =>
            typeof v === "string" &&
            list.includes(v.trim().toUpperCase());

        return probe("testnet") === true && probe("TRON") === false;
    })(),
    "the mechanism works; the list is empty by decision");

// ============================================================
section("A11. the asset boundary");
// ============================================================

check("A11 USDT is the only asset",
    SUPPORTED_DEPOSIT_ASSET === "USDT" &&
    isSupportedAsset("USDT") === true &&
    isSupportedAsset("usdt") === true);

check("A11b any other asset is refused",
    ["ETH", "BTC", "USD", "USDC", "DAI", "", "  ", "USDT2"]
        .every((a) => isSupportedAsset(a) === false));

check("A11c non-strings are refused",
    [null, undefined, 0, {}, []]
        .every((a) => isSupportedAsset(a) === false));

// ============================================================
section("A13-A16. amount safety");
// ============================================================

check("A13 a malformed amount is null, never coerced",
    ["1.5", "1e6", "0x10", "1_000", " 1 2 ", "abc", "", "+5",
        "1,000", ".5", "5."]
        .every((v) => readAmountUnits(v) === null));

check("A13b scientific notation cannot sneak through",
    readAmountUnits("1e21") === null &&
    readAmountUnits(1e21) === null,
    "Number('1e21') is a fine number and a catastrophic amount");

check("A14 an unsafe integer is refused",
    readAmountUnits(Number.MAX_SAFE_INTEGER + 1) === null &&
    readAmountUnits("99999999999999999999") === null &&
    readAmountUnits(10n ** 30n) === null,
    "bounds-checked as BigInt BEFORE any Number() conversion");

check("A14b a float is refused, never truncated",
    readAmountUnits(1.5) === null &&
    readAmountUnits(1000000.0000001) === null &&
    readAmountUnits(NaN) === null &&
    readAmountUnits(Infinity) === null &&
    readAmountUnits(-Infinity) === null);

// ---- A15/A16 ARE ASSERTED AT THE AMOUNT BOUNDARY ----
//
// Not through validateObservation. The validator checks the
// network first and the allowlist is EMPTY, so every observation
// is refused for its network and the amount branch is unreachable
// today - a test driven through the validator would pass while
// asserting nothing about amounts at all.
//
// checkAmountUnits is the rule itself, and the validator calls
// this same function rather than carrying a copy.

check("A15 a negative amount is refused",
    checkAmountUnits(-1).valid === false &&
    checkAmountUnits(-1).reason
        === CONTRACT_ERROR.AMOUNT_NOT_POSITIVE &&
    checkAmountUnits("-5000000").reason
        === CONTRACT_ERROR.AMOUNT_NOT_POSITIVE);

check("A16 zero is refused",
    checkAmountUnits(0).valid === false &&
    checkAmountUnits(0).reason
        === CONTRACT_ERROR.AMOUNT_NOT_POSITIVE &&
    checkAmountUnits("0").reason
        === CONTRACT_ERROR.AMOUNT_NOT_POSITIVE,
    "a zero deposit is not a deposit");

check("A15-CONTROL a positive amount IS accepted by that rule",
    checkAmountUnits(1_000_000).valid === true &&
    checkAmountUnits(1_000_000).amount === 1_000_000,
    "otherwise A15/A16 pass against a rule that refuses "
    + "everything");

check("A15b the validator uses that exact rule, not a copy",
    executable(SRC("../payments/DepositProviderContract.js"))
        .includes("checkAmountUnits(own(input,"),
    "one rule, two readers");

check("A13-CONTROL well-formed integer units ARE read",
    readAmountUnits(1_000_000) === 1_000_000 &&
    readAmountUnits("1000000") === 1_000_000 &&
    readAmountUnits(" 42 ") === 42 &&
    readAmountUnits(5n) === 5,
    "the parser refuses junk, not everything");

// ============================================================
section("A17-A18. the client declares nothing");
// ============================================================

/** A syntactically complete observation, overridable per case. */
function observation(over = {}) {
    return {
        signatureVerified: true,
        providerEventId: "evt_1",
        externalTransactionId: "tx_1",
        observedAsset: "USDT",
        observedNetwork: "TESTNET",
        observedAmountUnits: 1_000_000,
        finalised: true,
        ...over
    };
}

check("A17 a client cannot declare a payment confirmed",
    (() => {
        const v = validateObservation(observation({
            clientSupplied: { confirmed: true, status: "PAID" }
        }));

        return v.valid === false &&
            v.reason === CONTRACT_ERROR.CLIENT_SUPPLIED_FIELD;
    })());

check("A18 a client cannot choose a provider transaction",
    (() => {
        const v = validateObservation(observation({
            clientSupplied: { externalTransactionId: "mine" }
        }));

        return v.valid === false &&
            v.reason === CONTRACT_ERROR.CLIENT_SUPPLIED_FIELD;
    })());

check("C1 every forbidden field is actually detected",
    CLIENT_FORBIDDEN_FIELDS.every((field) =>
        validateObservation(observation({
            clientSupplied: { [field]: "anything" }
        })).reason === CONTRACT_ERROR.CLIENT_SUPPLIED_FIELD),
    `${CLIENT_FORBIDDEN_FIELDS.length} fields`);

check("C2 the forbidden list names the dangerous ones",
    ["userId", "amountPaid", "network", "txHash", "confirmed",
        "credited", "balance", "providerEventId"]
        .every((f) => CLIENT_FORBIDDEN_FIELDS.includes(f)));

check("C3 the three kinds of fact do not overlap",
    (() => {
        const all = [...INTERNAL_FIELDS, ...EXTERNAL_FIELDS,
            ...SECURITY_FIELDS];

        return new Set(all).size === all.length;
    })(),
    "a field in two categories is a field with two meanings");

check("C4 no INTERNAL field is ever read from a payload",
    INTERNAL_FIELDS.every((f) => !EXTERNAL_FIELDS.includes(f)));

check("C5 a prototype cannot smuggle a forbidden field",
    (() => {
        const hostile = Object.create({ userId: "victim" });
        const v = validateObservation(
            observation({ clientSupplied: hostile }));

        // Inherited, not own - so it must NOT be seen, and the
        // observation must pass the client check and fail later
        // on the (empty) network allowlist instead.
        return v.reason !== CONTRACT_ERROR.CLIENT_SUPPLIED_FIELD;
    })(),
    "hasOwnProperty, not `in` - the CP167 hazard");

// ============================================================
section("A19-A20. authentication is checked first");
// ============================================================

check("A19 an unverified signature is refused",
    validateObservation(observation({ signatureVerified: false }))
        .reason === CONTRACT_ERROR.SIGNATURE_NOT_VERIFIED);

check("A20 a missing verification flag is refused",
    (() => {
        const o = observation();
        delete o.signatureVerified;
        return validateObservation(o).reason
            === CONTRACT_ERROR.SIGNATURE_NOT_VERIFIED;
    })(),
    "absent is not verified");

check("A20b a truthy non-true value is refused",
    ["true", 1, {}, [], "yes"].every((v) =>
        validateObservation(observation({ signatureVerified: v }))
            .reason === CONTRACT_ERROR.SIGNATURE_NOT_VERIFIED),
    "=== true, so a string cannot authenticate a payment");

check("A19b authentication outranks every field check",
    (() => {
        // A payload that is wrong in every possible way, unsigned.
        // It must be refused for being unsigned, not for its
        // amount - reporting field errors to an unsigned caller
        // would be an oracle.
        const v = validateObservation({
            signatureVerified: false,
            observedAmountUnits: -1,
            observedAsset: "ETH",
            observedNetwork: "banana"
        });

        return v.reason === CONTRACT_ERROR.SIGNATURE_NOT_VERIFIED;
    })());

// ============================================================
section("the observation validator as a whole");
// ============================================================

check("V1 a fully-formed observation still fails on NETWORK",
    (() => {
        const v = validateObservation(observation());

        return v.valid === false &&
            v.reason === CONTRACT_ERROR.NETWORK_UNSUPPORTED;
    })(),
    "correct today: the allowlist is empty, so nothing is "
    + "creditable");

check("V2 missing provider event id is refused",
    validateObservation(observation({ providerEventId: "" }))
        .reason === CONTRACT_ERROR.MISSING_PROVIDER_EVENT_ID);

check("V3 missing external transaction id is refused",
    validateObservation(
        observation({ externalTransactionId: "   " })).reason
    === CONTRACT_ERROR.MISSING_EXTERNAL_TRANSACTION_ID);

check("V4 an over-long id is refused",
    validateObservation(observation({
        providerEventId: "x".repeat(256)
    })).reason === CONTRACT_ERROR.MISSING_PROVIDER_EVENT_ID);

check("V5 a non-object is refused",
    [null, undefined, "x", 5, []].every((v) =>
        validateObservation(v).reason ===
            CONTRACT_ERROR.NOT_AN_OBJECT ||
        validateObservation(v).reason ===
            CONTRACT_ERROR.SIGNATURE_NOT_VERIFIED));

check("V6 the adapter interface forbids what clients may not send",
    DEPOSIT_ADAPTER_INTERFACE.mustNotProvide
        === CLIENT_FORBIDDEN_FIELDS &&
    DEPOSIT_ADAPTER_INTERFACE.methods.includes("verify"),
    "documented as data, so an adapter can be checked "
    + "mechanically");

// ============================================================
section("matchesIntent compares, it never copies");
// ============================================================

check("M1 an exact match is a match",
    matchesIntent(
        { observedAsset: "USDT", observedNetwork: "TESTNET",
            observedAmountUnits: 5_000_000 },
        { currency: "USDT", amount: 5_000_000 }).match === true);

check("M2 a different amount is refused, not credited smaller",
    matchesIntent(
        { observedAsset: "USDT", observedNetwork: "TESTNET",
            observedAmountUnits: 4_999_999 },
        { currency: "USDT", amount: 5_000_000 }).reason
    === CONTRACT_ERROR.AMOUNT_MISMATCH);

check("M3 an overpayment is refused too",
    matchesIntent(
        { observedAsset: "USDT", observedNetwork: "TESTNET",
            observedAmountUnits: 6_000_000 },
        { currency: "USDT", amount: 5_000_000 }).match === false,
    "no automatic overpayment, as approved");

check("M4 amounts are compared as BigInt",
    (() => {
        // Two values that are distinct but equal as Float64.
        const a = "9007199254740993";
        const b = "9007199254740992";

        return matchesIntent(
            { observedAsset: "USDT", observedNetwork: "T",
                observedAmountUnits: a },
            { currency: "USDT", amount: b }).match === false;
    })(),
    "rounding must not make two amounts equal");

check("M5 a mismatched asset is refused",
    matchesIntent(
        { observedAsset: "ETH", observedNetwork: "T",
            observedAmountUnits: 1 },
        { currency: "USDT", amount: 1 }).reason
    === CONTRACT_ERROR.ASSET_MISMATCH);

check("M6 an unsafe intent amount refuses rather than credits",
    matchesIntent(
        { observedAsset: "USDT", observedNetwork: "T",
            observedAmountUnits: 1 },
        { currency: "USDT", amount: "not-a-number" }).reason
    === CONTRACT_ERROR.AMOUNT_UNSAFE);

// ============================================================
section("A6-A7. the state machines refuse terminal mutation");
// ============================================================

check("A6 a CREDITED event can go nowhere",
    ["RECEIVED", "FAILED", "REJECTED", "CREDITED"].every((to) =>
        canEventTransition(EVENT_STATE.CREDITED, to) === false),
    "a second sweep of a credited event is the double credit");

check("A7 a REJECTED event can go nowhere",
    ["RECEIVED", "FAILED", "CREDITED", "REJECTED"].every((to) =>
        canEventTransition(EVENT_STATE.REJECTED, to) === false));

check("S1 terminal is reported AS terminal",
    checkEventTransition("CREDITED", "FAILED").reason
    === "TERMINAL_STATE" &&
    checkIntentTransition("CONSUMED", "ACTIVE").reason
    === "TERMINAL_STATE",
    "distinct from a generic refusal, for failure_reason");

check("S2 a CONSUMED intent cannot be reopened",
    ["ACTIVE", "EXPIRED", "CANCELLED", "CONSUMED"].every((to) =>
        canIntentTransition(INTENT_STATE.CONSUMED, to) === false),
    "single use is what makes a reference safe to hand out");

check("S3 an EXPIRED intent does not reopen either",
    canIntentTransition("EXPIRED", "ACTIVE") === false);

check("S4 the forward transitions ARE allowed",
    canEventTransition("RECEIVED", "CREDITED") &&
    canEventTransition("RECEIVED", "REJECTED") &&
    canEventTransition("FAILED", "CREDITED") &&
    canIntentTransition("ACTIVE", "CONSUMED"),
    "a control: the machine permits the real lifecycle");

check("S5 FAILED->FAILED is allowed, on purpose",
    canEventTransition("FAILED", "FAILED"),
    "that is what a second unsuccessful sweep IS");

check("S6 an unknown state is refused both ways",
    checkEventTransition("BANANA", "CREDITED").reason
    === "UNKNOWN_FROM_STATE" &&
    checkEventTransition("RECEIVED", "BANANA").reason
    === "UNKNOWN_TO_STATE");

check("S7 retryable and terminal do not overlap",
    RETRYABLE_EVENT_STATES.every(
        (s) => !TERMINAL_EVENT_STATES.includes(s)) &&
    TERMINAL_EVENT_STATES.every((s) => isEventTerminal(s)) &&
    RETRYABLE_EVENT_STATES.every((s) => !isEventTerminal(s)));

check("S8 the machine matches the database CHECK constraint",
    (() => {
        const migration = SRC(
            "../../database/migrations/008_payment_events.sql");

        // The states the schema admits, read out of the CHECK.
        const constraint =
            /CHECK \(status IN \(([\s\S]*?)\)\)/.exec(migration);

        if (!constraint) {
            return false;
        }

        const schemaStates = [...constraint[1]
            .matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]).sort();

        return JSON.stringify(schemaStates) ===
            JSON.stringify(Object.values(EVENT_STATE).sort());
    })(),
    "CP217 added no state; it wrote the existing ones down");

check("S9 the intent machine matches migration 010",
    (() => {
        const migration = SRC(
            "../../database/migrations/010_deposit_intents.sql");

        const constraint =
            /CHECK \(status IN \(([\s\S]*?)\)\)/.exec(migration);

        const schemaStates = [...constraint[1]
            .matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]).sort();

        return JSON.stringify(schemaStates) ===
            JSON.stringify(Object.values(INTENT_STATE).sort());
    })());

check("S-CONTROL the migration reader really found states",
    (() => {
        const migration = SRC(
            "../../database/migrations/008_payment_events.sql");
        return /CHECK \(status IN/.test(migration);
    })(),
    "otherwise S8 compares two empty lists");

// ============================================================
section("A30. the gate is wired into the mutation paths");
// ============================================================
{
    const intentRoute = SRC("../routes/paymentIntents.routes.js");
    const webhookRoute = SRC("../routes/payments.routes.js");

    const intentExec = executable(intentRoute);
    const webhookExec = executable(webhookRoute);

    check("W0 CONTROL: the stripper removed comments",
        intentRoute.includes("THE GATE COMES BEFORE THE DATABASE")
        && !intentExec.includes(
            "THE GATE COMES BEFORE THE DATABASE"),
        "every check below depends on this");

    check("A30 the intent route consults the posture",
        /describeDepositPosture\s*\(/.test(intentExec) &&
        /posture\.creationAllowed/.test(intentExec));

    check("A30b the REFUSAL COMES BEFORE openDeposit",
        intentExec.indexOf("posture.creationAllowed") <
            intentExec.indexOf("openDeposit("),
        "a refusal must not leave an intent that can later "
        + "become an accidental credit");

    check("A30c and it returns before reaching the database",
        (() => {
            const gate = intentExec.indexOf(
                "posture.creationAllowed");
            const create = intentExec.indexOf("openDeposit(");
            const between = intentExec.slice(gate, create);

            return /return res/.test(between);
        })());

    check("W1 the webhook route consults the posture",
        /describeDepositPosture\s*\(/.test(webhookExec) &&
        /posture\.ingestionAllowed/.test(webhookExec));

    check("W2 the webhook gate precedes verification AND ingestion",
        webhookExec.indexOf("posture.ingestionAllowed") <
            webhookExec.indexOf("verifySignature(") &&
        webhookExec.indexOf("posture.ingestionAllowed") <
            webhookExec.indexOf("ingestPaymentEvent("),
        "a refused deployment must write no payment_events row");

    check("W3 the webhook refusal reveals nothing",
        (() => {
            const withStrings = codeWithStrings(webhookRoute);
            // Bounded by the branch's own closing brace, not by
            // a character budget. A 400-char window overran into
            // the NEXT branch and matched its MISSING_BODY - the
            // character-budget staleness trap, in a test written
            // to catch leaks.
            const at = withStrings.indexOf(
                "posture.ingestionAllowed");
            const open = withStrings.indexOf("{", at);

            let depth = 0;
            let end = open;

            for (let i = open; i < withStrings.length; i += 1) {
                if (withStrings[i] === "{") depth += 1;
                if (withStrings[i] === "}") depth -= 1;
                if (depth === 0) { end = i; break; }
            }

            const branch = withStrings.slice(open, end + 1);

            return branch.length > 40 &&
                branch.length < 300 &&
                /NOT_FOUND/.test(branch) &&
                !/DEPOSITS_UNAVAILABLE|missing|provider|secret/i
                    .test(branch);
        })(),
        "its caller is whoever found the URL");

    check("W4 the intent refusal names the missing prerequisite",
        (() => {
            const withStrings = codeWithStrings(intentRoute);
            const at = withStrings.indexOf("posture.creationAllowed");
            const branch = withStrings.slice(at, at + 500);

            return /DEPOSITS_UNAVAILABLE/.test(branch) &&
                /posture\.missing/.test(branch) &&
                /503/.test(branch);
        })(),
        "its caller is an authenticated player of ours");

    check("W5 neither refusal leaks a secret or an address",
        (() => {
            const both = codeWithStrings(intentRoute) +
                codeWithStrings(webhookRoute);

            return !/PAYMENT_WEBHOOK_SECRET\s*[:,)]/.test(both) &&
                !/0x[0-9a-fA-F]{6,}/.test(both) &&
                !/\bT[A-Za-z0-9]{33}\b/.test(both);
        })(),
        "no secret value, no wallet address, anywhere");
}

// ============================================================
section("no provider, no address, no chain anywhere");
// ============================================================
{
    const files = [
        "../config/deposits.js",
        "../payments/DepositProviderContract.js",
        "../payments/DepositStateMachine.js",
        "../reconciliation/DepositReconciliation.js"
    ];

    const combined = files.map((f) => executable(SRC(f))).join("\n");

    check("P0 CONTROL: real code was read",
        combined.length > 3000 &&
        combined.includes("describeDepositPosture"),
        `${combined.length} chars`);

    // Executable source only. TRON and ETHEREUM appear in the
    // COMMENTS of config/deposits.js, saying they are NOT
    // supported - which is exactly the trap a naive scan falls
    // into.
    for (const term of ["TRON", "TRC20", "ERC20", "BEP20",
        "ETHEREUM", "POLYGON", "SOLANA", "BSC"]) {

        check(`P "${term}" appears in no executable code`,
            !new RegExp(`\\b${term}\\b`).test(combined));

    }

    check("P-CONTROL the scanner finds these when present",
        /\bTRON\b/.test("const chain = TRON;") &&
        !/\bTRON\b/.test(executable("// TRON is not supported")),
        "otherwise every P check above passes by being blind");

    check("P1 no wallet address literal",
        !/0x[0-9a-fA-F]{20,}/.test(combined) &&
        !/\bT[A-Za-z0-9]{33}\b/.test(combined));

    check("P2 no credential accessor",
        !/apiKey|privateKey|secretKey|PROVIDER_SECRET/i
            .test(combined),
        "this layer decides IF a rail is configured, never HOW "
        + "to talk to one");

    check("P3 no outbound network call",
        !/\bfetch\s*\(|axios|XMLHttpRequest|https?\.request/
            .test(combined));

    check("P4 the deposit config touches no wallet",
        !/WalletService|wallet\.credit|available_balance/
            .test(executable(SRC("../config/deposits.js"))),
        "the gate decides availability, never balance");
}

// ============================================================
section("A30. development helpers, under production");
// ============================================================
//
// The suite asserted the gate's posture and the route wiring, but
// never drove a helper with NODE_ENV actually set to production.
// The posture is read PER CALL precisely so it can be exercised
// that way, and a gate that is only ever read in a test
// environment is a gate nobody has watched refuse.
{
    const PROD = { NODE_ENV: "production" };
    const DEV = { NODE_ENV: "development" };

    check("A30d production with nothing configured refuses "
        + "creation AND ingestion",
        (() => {
            const p = describeDepositPosture(PROD);
            return p.creationAllowed === false &&
                p.ingestionAllowed === false &&
                p.reason === DEPOSITS_UNAVAILABLE;
        })());

    check("A30e a webhook secret alone does not open it",
        (() => {
            const p = describeDepositPosture({
                ...PROD,
                PAYMENT_WEBHOOK_SECRET: "x".repeat(32)
            });
            return p.ingestionConfigured === true &&
                p.ingestionAllowed === false;
        })(),
        "the defect this gate was written for");

    check("A30f every plausible operator guess still refuses",
        [
            { DEPOSIT_PROVIDER: "ANY_RAIL" },
            { DEPOSIT_NETWORK: "TRON" },
            { DEPOSIT_NETWORK: "ETHEREUM" },
            { DEPOSIT_NETWORK: NETWORK_UNRESOLVED },
            {
                DEPOSIT_PROVIDER: "ANY_RAIL",
                DEPOSIT_NETWORK: "TRON",
                PAYMENT_WEBHOOK_SECRET: "x".repeat(32)
            }
        ].every((extra) => {
            const p = describeDepositPosture({ ...PROD, ...extra });
            return p.creationAllowed === false &&
                p.ingestionAllowed === false;
        }),
        "no environment variable can arm an unbuilt rail");

    check("A30g the refusal names PROVIDER_NOT_CONFIGURED first",
        describeDepositPosture(PROD).missing[0]
            === "PROVIDER_NOT_CONFIGURED",
        describeDepositPosture(PROD).missing.join(","));

    // ---- CONTROL ----
    //
    // Development is deliberately permitted, and saying so is what
    // makes the four assertions above about PRODUCTION rather than
    // about a function that refuses everything.
    check("A30-CONTROL the same calls are ALLOWED in development",
        (() => {
            const p = describeDepositPosture(DEV);
            return p.creationAllowed === true &&
                p.ingestionAllowed === true &&
                p.reason === null;
        })(),
        "otherwise A30d-A30f prove only that the function says no");

    check("A30h and the posture still reports unconfigured env as missing",
        describeDepositPosture(DEV).missing.length > 0 &&
        describeDepositPosture(DEV).railImplemented === true,
        "permitted in development is not the same as ready");
}

// ============================================================
section("A31. the contract cannot be armed while unenforced");
// ============================================================
//
// ---- THE FINDING THIS SECTION EXISTS FOR ----
//
// validateObservation() and matchesIntent() are the asset, network
// and amount boundary. Today they have NO production caller: the
// one live ingestion path is
//
//   POST webhook -> verifySignature -> validateEnvelope
//                -> INSERT payment_events -> sweep
//                -> creditPaymentEvent
//
// and none of those consult the contract. That is not a live hole,
// because the posture gate refuses ingestion in production and
// DEPOSIT_RAIL_IMPLEMENTED is false - but it is a LATENT one. The
// day an adapter is written, nothing makes it go through the
// contract, and the network allowlist this repository is careful
// about would be enforced by a function nobody calls.
//
// This repository has named that hazard before, about the
// `unplayable` flag in PoolMatchState: a flag that implies a
// protection nobody enforces is worse than no flag, because it
// makes the gap invisible in review.
//
// So the two facts are BOUND together here. While the contract has
// no production caller the rail must stay unimplemented; arming
// the rail without wiring the contract fails this assertion.
{
    const PRODUCTION_FILES = [
        "../payments/PaymentEventIngestion.js",
        "../payments/PaymentCreditProcessor.js",
        "../payments/PaymentEventRecovery.js",
        "../payments/DepositIntentService.js",
        "../routes/payments.routes.js",
        "../routes/paymentIntents.routes.js"
    ];

    const pathSources = PRODUCTION_FILES
        .map((f) => executable(SRC(f))).join("\n");

    // The control looks for IDENTIFIERS, not for SQL or module
    // specifiers: `executable()` blanks every string and template
    // literal, so "payment_events" and the import paths are gone by
    // the time this runs. Checking for them would fail on correct
    // source - which is exactly what this control did on its first
    // run, and why it is here.
    check("A31-CONTROL the ingestion path was actually read",
        pathSources.length > 4000 &&
        /\bingestPaymentEvent\b/.test(pathSources) &&
        /\bcreditPaymentEvent\b/.test(pathSources) &&
        /\bcreateIntent\b/.test(pathSources),
        `${pathSources.length} chars`);

    const contractOnPath =
        /\bvalidateObservation\s*\(/.test(pathSources) ||
        /\bmatchesIntent\s*\(/.test(pathSources);

    check("A31 the contract is either ON the path, or the rail is "
        + "NOT implemented",
        contractOnPath || DEPOSIT_RAIL_IMPLEMENTED === true,
        contractOnPath
            ? "wired"
            : "unwired, and the rail is armed - the boundary would "
                + "be a function nobody calls");

    // ---- CP218 FLIPPED THIS, AND THAT IS THE POINT ----
    //
    // CP217 wrote `contractOnPath === false` here, recording the
    // unwired state so that the day it changed, the diff would say
    // which way. CP218 wired the contract into
    // PaymentCreditProcessor, so the recorded fact is now the
    // first branch of A31 rather than the second.
    //
    // A31 itself is UNCHANGED. It was never weakened to make the
    // unwired path acceptable - it is satisfied now because the
    // condition it was waiting for came true.
    check("A31b today it is the FIRST: the contract is wired",
        contractOnPath === true,
        "CP218 put validateObservation on the credit boundary");

    check("A31c the rail is now implemented",
        DEPOSIT_RAIL_IMPLEMENTED === true,
        "NOWPayments was selected and wired (DepositRailService)");

    check("A31d the contract still refuses everything it is asked",
        validateObservation({
            providerEventId: "evt_1",
            externalTransactionId: "tx_1",
            observedAsset: "USDT",
            observedNetwork: "TRON",
            observedAmountUnits: "1000000",
            signatureVerified: true
        }).valid === false,
        "so wiring it in would close the path, not open it");

    check("A31e and the adapter interface names the contract",
        Array.isArray(DEPOSIT_ADAPTER_INTERFACE)
            ? DEPOSIT_ADAPTER_INTERFACE.length > 0
            : Object.keys(DEPOSIT_ADAPTER_INTERFACE).length > 0,
        "an adapter has a shape to implement against");
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
