// ============================================================
// NOWPAYMENTS DEPOSIT ADAPTER (CP390)
// ============================================================
//
// Four claims are under test:
//
//   1. STATUS. Exactly one NOWPayments status credits, and it is
//      `finished`. `confirmed` does not.
//
//   2. MONEY. A provider decimal becomes integer minor units
//      losslessly or not at all, read from the RAW BYTES rather
//      than from a parse that has already been through a float.
//
//   3. NETWORK. A provider currency code becomes a canonical
//      network through a written table, never through string
//      surgery, and naming one activates nothing.
//
//   4. ARCHITECTURE. The provider-neutral pieces are untouched,
//      the allowlists stay empty, and nothing here can move money.
//
// ---- WHY THE COMMENT STRIPPER IS ORDERED THIS WAY ----
//
// Section F scans the provider sources for float money
// operations. Those sources NAME the banned operations in their
// comments, explaining why they are not used - so a naive scan
// would fire on the safety rail's own documentation. That is the
// detector-poisoning defect CP359 introduced and CP361 fixed.
//
// executable() therefore strips comments first, and in the order
// CP352 established: `//` LINES FIRST, block comments SECOND.
// The other order is the CP351 defect - a `//` line containing
// `/*` becomes a false block-comment opener and deletes the rest
// of the file, which silently empties the scan rather than
// failing it.

import fs from "node:fs";
import path from "node:path";

import {
    UNITS_PER_USDT
} from "../config/stakes.js";
import {
    SUPPORTED_DEPOSIT_NETWORKS
} from "../config/deposits.js";
import {
    CLIENT_FORBIDDEN_FIELDS,
    DEPOSIT_ADAPTER_INTERFACE,
    EXTERNAL_FIELDS,
    INTERNAL_FIELDS,
    CONTRACT_ERROR,
    validateObservation
} from "../payments/DepositProviderContract.js";
import {
    KNOWN_NETWORKS,
    NETWORK_UNRESOLVED
} from "../payments/NetworkRegistry.js";

import {
    createNowPaymentsIpnSignature
} from "../providers/nowpayments/signature.js";
import {
    IPN_SIGNATURE_HEADER,
    PROVIDER_ID,
    UNVERIFIED_PROVIDER_FACTS,
    describeNowPaymentsPosture
} from "../providers/nowpayments/config.js";
import {
    AMOUNT_ERROR,
    DECIMALS,
    DEPOSIT_MINIMUM_UNITS,
    checkDepositMinimum,
    decimalTokensToUnits,
    readAmountLiteral
} from "../providers/nowpayments/amount.js";
import {
    CANONICAL_TO_NOWPAYMENTS_CODE,
    MAPPED_NETWORKS,
    mapTargetsAreKnown,
    networkForPayCurrency,
    payCurrencyForNetwork
} from "../providers/nowpayments/networks.js";
import {
    CREDITABLE_STATUSES,
    DISPOSITION,
    NOWPAYMENTS_STATUSES,
    dispositionFor,
    isCreditable,
    isTerminal
} from "../providers/nowpayments/status.js";
import {
    AMOUNT_FIELD,
    capability,
    checkPolicy,
    normalise,
    nowPaymentsDepositAdapter,
    verify
} from "../providers/nowpayments/adapter.js";
import {
    CREATE_OUTCOME,
    MAX_ATTEMPTS,
    RETRY_ON_TIMEOUT,
    createPayment
} from "../providers/nowpayments/client.js";

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {

    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
    }

}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

function threw(fn) {

    try {
        fn();
        return false;
    } catch {
        return true;
    }

}

const REPO_ROOT = process.cwd();

const PROVIDER_DIR = path.join(
    REPO_ROOT, "server/providers/nowpayments");

const read = (relative) =>
    fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");

/**
 * Executable source only. See the header for the ordering.
 */
const executable = (source) => source
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");

console.log("\nNOWPAYMENTS DEPOSIT ADAPTER\n");

const SECRET = "cp390-test-secret";

/** A finished IPN, as the provider is claimed to send one. */
const finishedPayload = Object.freeze({
    payment_id: "CP390-5001",
    payment_status: "finished",
    pay_currency: "usdttrc20",
    price_currency: "USDT",
    price_amount: 25,
    pay_amount: 25,
    actually_paid: 25,
    order_id: "deposit-5001"
});

/**
 * The raw body and a matching signature.
 *
 * Built by signing the payload, because the SIGNATURE scheme is
 * already pinned by its own deterministic vector in
 * NowPaymentsSignatureTest. What this suite tests is the adapter
 * ON TOP of a verified signature, so reusing the signer here is
 * not circular - the thing under test is not the HMAC.
 */
const rawOf = (payload) => Buffer.from(
    JSON.stringify(payload), "utf8");

const headersFor = (payload, secret = SECRET) => ({
    [IPN_SIGNATURE_HEADER]:
        createNowPaymentsIpnSignature(payload, secret)
});

const envWith = (secret = SECRET) => ({
    NOWPAYMENTS_IPN_SECRET: secret,
    NOWPAYMENTS_API_KEY: "cp390-test-api-key"
});

// ============================================================
section("A. status mapping - nine documented states");
// ============================================================

check("A1 all nine documented statuses are mapped",
    NOWPAYMENTS_STATUSES.length === 9 &&
    NOWPAYMENTS_STATUSES.every((status) =>
        dispositionFor(status) !== undefined),
    String(NOWPAYMENTS_STATUSES.length));

check("A2 EXACTLY ONE status is creditable",
    CREDITABLE_STATUSES.length === 1,
    JSON.stringify(CREDITABLE_STATUSES));

check("A3 and that status is `finished`",
    CREDITABLE_STATUSES[0] === "finished" &&
    isCreditable("finished") === true);

check("A4 `confirmed` is NOT creditable - chain-confirmed to the " +
    "PROVIDER is not settled to us",
    isCreditable("confirmed") === false &&
    dispositionFor("confirmed") === DISPOSITION.PENDING);

check("A5 failed, refunded and expired are REFUSED and never credit",
    ["failed", "refunded", "expired"].every((status) =>
        dispositionFor(status) === DISPOSITION.REFUSED &&
        isCreditable(status) === false));

check("A6 waiting, confirming and sending are PENDING",
    ["waiting", "confirming", "sending"].every((status) =>
        dispositionFor(status) === DISPOSITION.PENDING));

check("A7 partially_paid is REVIEW, never an automatic credit",
    dispositionFor("partially_paid") === DISPOSITION.REVIEW &&
    isCreditable("partially_paid") === false);

check("A8 an UNKNOWN status holds for review rather than " +
    "crediting or discarding",
    dispositionFor("teleported") === DISPOSITION.REVIEW &&
    dispositionFor("") === DISPOSITION.REVIEW &&
    dispositionFor(null) === DISPOSITION.REVIEW &&
    dispositionFor(42) === DISPOSITION.REVIEW);

check("A9 case and surrounding whitespace do not change a " +
    "disposition",
    dispositionFor("  FINISHED  ") === DISPOSITION.CREDITABLE &&
    dispositionFor("Refunded") === DISPOSITION.REFUSED);

check("A10 terminal means creditable or refused, never pending",
    isTerminal("finished") === true &&
    isTerminal("refunded") === true &&
    isTerminal("confirming") === false &&
    isTerminal("partially_paid") === false);

// ============================================================
section("B. money - lossless or refused, never rounded");
// ============================================================

check(`B1 the scale is derived from UNITS_PER_USDT (${DECIMALS} dp)`,
    DECIMALS === 6 && UNITS_PER_USDT === 1_000_000,
    `${DECIMALS} / ${UNITS_PER_USDT}`);

check("B2 a whole number converts exactly",
    decimalTokensToUnits("25").units === 25_000_000 &&
    decimalTokensToUnits(25).units === 25_000_000);

check("B3 a decimal converts exactly",
    decimalTokensToUnits("10.5").units === 10_500_000 &&
    decimalTokensToUnits("0.000001").units === 1);

check("B4 trailing zeros are not excess precision",
    decimalTokensToUnits("10.5000000000").units === 10_500_000);

check("B5 excess precision is REFUSED, not rounded",
    decimalTokensToUnits("10.0000001").valid === false &&
    decimalTokensToUnits("10.0000001").reason ===
        AMOUNT_ERROR.PRECISION_EXCEEDED);

check("B6 exponent notation is refused rather than interpreted",
    decimalTokensToUnits("1e7").reason ===
        AMOUNT_ERROR.EXPONENT_NOTATION);

check("B7 a negative amount is refused",
    decimalTokensToUnits("-10").reason === AMOUNT_ERROR.NEGATIVE);

check("B8 malformed shapes are refused",
    [".5", "5.", "", "1,000", "ten", "1 0", {}, null, true]
        .every((value) => decimalTokensToUnits(value).valid === false));

check("B9 a float-damaged Number is refused rather than trusted",
    decimalTokensToUnits(10.1).valid === false,
    JSON.stringify(decimalTokensToUnits(10.1)));

// ---- THE ONE THAT MATTERS ----
//
// This is the CP374 defect class made visible: the parse has
// already lost the digits, and only the raw text still has them.

const lossyBody = '{"payment_id":"x","actually_paid":10.1}';

// A literal with more digits than a double can carry. The parse
// is DEMONSTRABLY lossy here, which is what makes the
// raw-literal reader necessary rather than decorative.
const PRECISE_LITERAL = "10.123456789012345678";

const preciseBody =
    `{"payment_id":"x","actually_paid":${PRECISE_LITERAL}}`;

check("B10 JSON.parse DEMONSTRABLY loses digits - the parsed " +
    "value no longer stringifies to what was sent",
    String(JSON.parse(preciseBody).actually_paid) !==
        PRECISE_LITERAL,
    `${String(JSON.parse(preciseBody).actually_paid)} ` +
    `vs ${PRECISE_LITERAL}`);

check("B11 the raw literal keeps every character, where the " +
    "parse did not",
    readAmountLiteral(preciseBody, "actually_paid").literal ===
        PRECISE_LITERAL &&
    readAmountLiteral(lossyBody, "actually_paid").literal === "10.1");

check("B11b and such a value is REFUSED rather than truncated " +
    "into something storable",
    decimalTokensToUnits(PRECISE_LITERAL).reason ===
        AMOUNT_ERROR.PRECISION_EXCEEDED);

check("B12 and converts exactly, where the parsed Number refuses",
    decimalTokensToUnits(
        readAmountLiteral(lossyBody, "actually_paid").literal
    ).units === 10_100_000 &&
    decimalTokensToUnits(
        JSON.parse(lossyBody).actually_paid).valid === false);

check("B13 a quoted decimal string is read too - providers " +
    "switch between the two",
    readAmountLiteral(
        '{"actually_paid":"10.5"}', "actually_paid").literal ===
        "10.5");

check("B14 a DUPLICATED key is refused, not resolved by picking " +
    "one - JSON.parse would silently keep the last",
    readAmountLiteral(
        '{"actually_paid":10,"actually_paid":9999}',
        "actually_paid").reason === AMOUNT_ERROR.AMBIGUOUS);

check("B15 an absent key is refused",
    readAmountLiteral('{"payment_id":"x"}', "actually_paid")
        .reason === AMOUNT_ERROR.NOT_PRESENT);

check("B16 the key appearing as a VALUE elsewhere does not " +
    "confuse the reader",
    readAmountLiteral(
        '{"note":"actually_paid","actually_paid":7}',
        "actually_paid").literal === "7");

check("B17 a value past MAX_SAFE_INTEGER is refused as UNSAFE",
    decimalTokensToUnits("90071992547.409929").reason ===
        AMOUNT_ERROR.UNSAFE,
    JSON.stringify(decimalTokensToUnits("90071992547.409929")));

// ============================================================
section("C. network - a written table, activating nothing");
// ============================================================

check("C1 every network the table names is KNOWN to the registry",
    mapTargetsAreKnown() === true,
    JSON.stringify(MAPPED_NETWORKS));

check("C2 the table covers all six known networks",
    MAPPED_NETWORKS.length === KNOWN_NETWORKS.length &&
    KNOWN_NETWORKS.every((network) =>
        MAPPED_NETWORKS.includes(network)),
    `${MAPPED_NETWORKS.length} vs ${KNOWN_NETWORKS.length}`);

check("C3 usdttrc20 resolves to the CHAIN, not the token standard",
    networkForPayCurrency("usdttrc20") === "USDT_TRON");

check("C4 each code resolves to its own chain",
    networkForPayCurrency("usdterc20") === "USDT_ETHEREUM" &&
    networkForPayCurrency("usdtbsc") === "USDT_BSC" &&
    networkForPayCurrency("usdtmatic") === "USDT_POLYGON" &&
    networkForPayCurrency("usdtsol") === "USDT_SOLANA" &&
    networkForPayCurrency("usdtarb") === "USDT_ARBITRUM");

check("C5 a TOKEN STANDARD is not a network - CP220's rule holds",
    networkForPayCurrency("TRC20") === NETWORK_UNRESOLVED &&
    networkForPayCurrency("ERC20") === NETWORK_UNRESOLVED &&
    networkForPayCurrency("BEP20") === NETWORK_UNRESOLVED);

check("C6 a chain name alone is not a code",
    networkForPayCurrency("TRON") === NETWORK_UNRESOLVED &&
    networkForPayCurrency("USDT_TRON") === NETWORK_UNRESOLVED);

check("C7 an unknown code resolves to the SENTINEL, never a guess",
    networkForPayCurrency("usdtmystery") === NETWORK_UNRESOLVED &&
    networkForPayCurrency("btc") === NETWORK_UNRESOLVED &&
    networkForPayCurrency("") === NETWORK_UNRESOLVED &&
    networkForPayCurrency(null) === NETWORK_UNRESOLVED);

check("C8 case and whitespace do not change a resolution",
    networkForPayCurrency("  USDTTRC20  ") === "USDT_TRON");

check("C9 the reverse map round-trips every canonical network",
    MAPPED_NETWORKS.every((network) =>
        networkForPayCurrency(
            payCurrencyForNetwork(network)) === network));

check("C10 the reverse map refuses a network it has no code for",
    payCurrencyForNetwork("USDT_MYSTERY") === null &&
    payCurrencyForNetwork("TRC20") === null &&
    payCurrencyForNetwork(null) === null);

check("C11 Polygon's two spellings agree, and the canonical " +
    "direction picks one deterministically",
    networkForPayCurrency("usdtmatic") ===
        networkForPayCurrency("usdtpolygon") &&
    CANONICAL_TO_NOWPAYMENTS_CODE.USDT_POLYGON === "usdtmatic");

    // 13 Dec 2026 (DP2d decision): Sir emptied the deposit
    // allowlist - deposits OFF. The adapter still maps
    // usdttrc20 to USDT_TRON (C11), but no network is
    // allowlisted for deposits until he decides otherwise.
check("C12 the deposit allowlist is EMPTY - the adapter still maps "
    + "usdttrc20 to USDT_TRON, but deposits are off",
    SUPPORTED_DEPOSIT_NETWORKS.length === 0,
    String(SUPPORTED_DEPOSIT_NETWORKS));

// ============================================================
section("D. the adapter against the declared interface");
// ============================================================

check("D1 it implements every method the interface declares",
    DEPOSIT_ADAPTER_INTERFACE.methods.every((method) =>
        typeof nowPaymentsDepositAdapter[method] === "function"),
    JSON.stringify(DEPOSIT_ADAPTER_INTERFACE.methods));

check("D2 the provider id is the stored, upper-case form and " +
    "fits the VARCHAR(30) column",
    PROVIDER_ID === "NOWPAYMENTS" &&
    PROVIDER_ID === PROVIDER_ID.toUpperCase() &&
    PROVIDER_ID.length <= 30);

const normalised = normalise(rawOf(finishedPayload));

check("D3 a finished IPN normalises",
    normalised.valid === true,
    JSON.stringify(normalised));

check("D4 the observation carries EXACTLY the EXTERNAL_FIELDS",
    JSON.stringify(Object.keys(normalised.observation).sort()) ===
        JSON.stringify([...EXTERNAL_FIELDS].sort()),
    JSON.stringify(Object.keys(normalised.observation).sort()));

check("D5 it invents NO internal field - no userId, no intent, " +
    "no expected amount",
    INTERNAL_FIELDS.every((field) =>
        !Object.prototype.hasOwnProperty.call(
            normalised.observation, field)));

check("D6 and no field a client could have supplied leaks in " +
    "under a client's name",
    ["credited", "balance", "walletId", "userId", "confirmed",
        "amountPaid", "txHash", "transactionHash", "network",
        "status"].every((field) =>
        !Object.prototype.hasOwnProperty.call(
            normalised.observation, field)));

check("D7 the amount is the ACTUALLY PAID figure, in minor units",
    AMOUNT_FIELD === "actually_paid" &&
    normalised.observation.observedAmountUnits === 25_000_000);

check("D8 `finalised` is true ONLY for a creditable status",
    normalised.observation.finalised === true &&
    normalise(rawOf({ ...finishedPayload,
        payment_status: "confirmed" })).observation.finalised ===
        false &&
    normalise(rawOf({ ...finishedPayload,
        payment_status: "waiting" })).observation.finalised ===
        false);

check("D9 confirmations is NULL - the provider does not document " +
    "one and a plausible zero would be fabricated",
    normalised.observation.confirmations === null);

// ---- IDEMPOTENCY: the derived event identity ----

const confirmingId = normalise(rawOf({ ...finishedPayload,
    payment_status: "confirming" })).observation.providerEventId;

check("D10 a REDELIVERY of the same status yields the SAME event " +
    "id - which is what makes the endpoint idempotent",
    normalise(rawOf(finishedPayload)).observation.providerEventId ===
        normalised.observation.providerEventId);

check("D11 a status TRANSITION yields a DIFFERENT event id - so " +
    "the second IPN is not discarded as a duplicate",
    confirmingId !== normalised.observation.providerEventId,
    `${confirmingId} vs ${normalised.observation.providerEventId}`);

check("D12 the external transaction id is the provider's " +
    "immutable payment id, unchanged across statuses",
    normalised.observation.externalTransactionId === "CP390-5001" &&
    normalise(rawOf({ ...finishedPayload,
        payment_status: "confirming" }))
        .observation.externalTransactionId === "CP390-5001");

check("D13 a payload with no payment_id or no status is refused",
    normalise(rawOf({ payment_status: "finished" })).valid === false &&
    normalise(rawOf({ payment_id: "x" })).valid === false);

check("D14 non-Buffer input and malformed JSON are refused",
    normalise("not a buffer").valid === false &&
    normalise(Buffer.from("{nope", "utf8")).valid === false &&
    normalise(Buffer.from("[1,2]", "utf8")).valid === false);

check("D15 the amount reaches the observation from the BYTES - a " +
    "float-damaged decimal still converts exactly",
    normalise(Buffer.from(
        JSON.stringify(finishedPayload)
            .replace('"actually_paid":25', '"actually_paid":10.1'),
        "utf8")).observation.observedAmountUnits === 10_100_000);

check("D16 capability answers UNRESOLVED - no network has been " +
    "established, and that is not a placeholder",
    capability().network === NETWORK_UNRESOLVED &&
    capability().asset === "USDT");

// ============================================================
section("E. verification, through the adapter");
// ============================================================

check("E1 a correctly signed IPN verifies",
    verify(rawOf(finishedPayload), headersFor(finishedPayload),
        envWith()) === true);

check("E2 a tampered body does not verify",
    verify(rawOf({ ...finishedPayload, actually_paid: 9999 }),
        headersFor(finishedPayload), envWith()) === false);

check("E3 an absent signature header does not verify",
    verify(rawOf(finishedPayload), {}, envWith()) === false);

check("E4 the header is found whatever its case",
    verify(rawOf(finishedPayload), {
        "X-NOWPayments-Sig":
            createNowPaymentsIpnSignature(finishedPayload, SECRET)
    }, envWith()) === true);

check("E5 a REPEATED signature header is refused - two " +
    "signatures is not one signature",
    verify(rawOf(finishedPayload), {
        [IPN_SIGNATURE_HEADER]: [
            createNowPaymentsIpnSignature(finishedPayload, SECRET),
            "second"
        ]
    }, envWith()) === false);

check("E6 malformed bytes do not verify",
    verify(Buffer.from("{nope", "utf8"),
        headersFor(finishedPayload), envWith()) === false);

check("E7 a MISSING secret THROWS - a configuration fault must " +
    "not look like an attack in the logs",
    threw(() => verify(rawOf(finishedPayload),
        headersFor(finishedPayload), {})) &&
    threw(() => verify("not a buffer", {}, {})));

check("E8 the posture reports PRESENCE ONLY - no value, no " +
    "prefix, no length",
    (() => {

        const posture = describeNowPaymentsPosture(envWith());
        const serialised = JSON.stringify(posture);

        return posture.hasIpnSecret === true &&
            posture.hasApiKey === true &&
            posture.credentialsConfigured === true &&
            !serialised.includes(SECRET) &&
            !serialised.includes("cp390-test-api-key") &&
            posture.networkActivated === false &&
            posture.depositRailImplemented === false;

    })());

check("E9 an unconfigured deployment reports what is missing, " +
    "without values",
    describeNowPaymentsPosture({}).credentialsConfigured === false &&
    describeNowPaymentsPosture({}).missing.length === 2);

check("E10 whitespace is not a credential",
    describeNowPaymentsPosture({
        NOWPAYMENTS_IPN_SECRET: "   ",
        NOWPAYMENTS_API_KEY: "\t"
    }).credentialsConfigured === false);

// ============================================================
section("F. the contract boundary - fail-closed today");
// ============================================================

const attested = {
    ...normalised.observation,
    signatureVerified: true
};

    // 13 Dec 2026 (DP2d decision): Sir emptied the deposit
    // allowlist, so the DEFAULT allowlist now refuses the
    // finished TRC-20 observation. Acceptance with a network
    // injected is still proven by F2 - the mapping is
    // contract-shaped, not merely refused.
check("F1 with the default allowlist (EMPTY since Sir's decision "
    + "13 Dec 2026) the finished TRC-20 observation is REFUSED, "
    + "and an unlisted network is still refused",
    (() => {

        const result = validateObservation(attested);
        const other = validateObservation(attested, { networks: [] });

        return result.valid === false &&
            result.reason === CONTRACT_ERROR.NETWORK_UNSUPPORTED &&
            other.valid === false &&
            other.reason === CONTRACT_ERROR.NETWORK_UNSUPPORTED;

    })(),
    JSON.stringify(validateObservation(attested)));

check("F2 with a network injected, the observation is ACCEPTED - " +
    "proving the mapping is contract-shaped, not merely refused",
    (() => {

        const result = validateObservation(attested,
            { networks: ["USDT_TRON"] });

        return result.valid === true &&
            result.observation.observedAmountUnits === 25_000_000 &&
            result.observation.observedNetwork === "USDT_TRON" &&
            result.observation.finalised === true;

    })(),
    JSON.stringify(validateObservation(attested,
        { networks: ["USDT_TRON"] })));

check("F3 an UNSIGNED observation is refused before anything " +
    "reads its content",
    validateObservation(normalised.observation,
        { networks: ["USDT_TRON"] }).reason ===
        CONTRACT_ERROR.SIGNATURE_NOT_VERIFIED);

check("F4 an unresolved network is refused with its OWN reason, " +
    "distinct from unsupported",
    validateObservation({
        ...normalise(rawOf({ ...finishedPayload,
            pay_currency: "usdtmystery" })).observation,
        signatureVerified: true
    }, { networks: ["USDT_TRON"] }).reason ===
        CONTRACT_ERROR.NETWORK_UNRESOLVED);

check("F5 a non-final status is refused as NOT_FINALISED",
    validateObservation({
        ...normalise(rawOf({ ...finishedPayload,
            payment_status: "confirmed" })).observation,
        signatureVerified: true
    }, { networks: ["USDT_TRON"] }).reason ===
        CONTRACT_ERROR.NOT_FINALISED);

check("F6 a non-USDT asset is refused",
    validateObservation({
        ...normalise(rawOf({ ...finishedPayload,
            price_currency: "BTC" })).observation,
        signatureVerified: true
    }, { networks: ["USDT_TRON"] }).reason ===
        CONTRACT_ERROR.ASSET_UNSUPPORTED);

// ============================================================
section("G. the platform minimum, outside the money parser");
// ============================================================

check("G1 the minimum is 10 USDT = 10,000,000 units, DERIVED " +
    "from the shared scale",
    DEPOSIT_MINIMUM_UNITS === 10_000_000 &&
    DEPOSIT_MINIMUM_UNITS === 10 * UNITS_PER_USDT);

check("G2 below the minimum is refused",
    checkDepositMinimum(9_999_999).valid === false &&
    checkDepositMinimum(9_999_999).reason ===
        AMOUNT_ERROR.BELOW_MINIMUM);

check("G3 exactly the minimum is accepted - the boundary is " +
    "inclusive",
    checkDepositMinimum(10_000_000).valid === true);

check("G4 the adapter's policy check applies it to an observation",
    checkPolicy(normalised.observation).valid === true &&
    checkPolicy({ observedAmountUnits: 1 }).reason ===
        AMOUNT_ERROR.BELOW_MINIMUM);

check("G5 the minimum is NOT inside the shared contract - a " +
    "pricing change must not edit a money parser (CP380)",
    !/10_000_000|10000000/.test(
        executable(read("server/payments/DepositProviderContract.js"))),
    "a business limit has leaked into the contract");

check("G6 a part payment below the floor is caught by policy " +
    "even though the contract would accept the shape",
    (() => {

        const part = normalise(Buffer.from(
            JSON.stringify(finishedPayload)
                .replace('"actually_paid":25', '"actually_paid":5'),
            "utf8"));

        return validateObservation(
            { ...part.observation, signatureVerified: true },
            { networks: ["USDT_TRON"] }).valid === true &&
            checkPolicy(part.observation).valid === false;

    })());

// ============================================================
section("H. the outbound client - inert, and never retried");
// ============================================================

check("H1 a timed-out create is explicitly NOT retried",
    RETRY_ON_TIMEOUT === false && MAX_ATTEMPTS === 1);

check("H2 a network outside the allowlist is refused before " +
    "opening a socket",
    await (async () => {

        let called = false;

        const result = await createPayment({
            network: "USDT_ETHEREUM",
            amountUnits: 25_000_000,
            orderId: "deposit-5001"
        }, {
            env: envWith(),
            fetchImpl: () => {
                called = true;
                throw new Error("must not be reached");
            }
        });

        return called === false &&
            result.outcome === CREATE_OUTCOME.REFUSED &&
            result.reason === "NETWORK_UNSUPPORTED";

    })());

check("H3 with no API key it refuses and opens no socket",
    await (async () => {

        let called = false;

        const result = await createPayment({
            network: "USDT_TRON",
            amountUnits: 25_000_000,
            orderId: "x"
        }, {
            env: {},
            fetchImpl: () => {
                called = true;
                throw new Error("must not be reached");
            }
        });

        return called === false &&
            result.outcome === CREATE_OUTCOME.REFUSED;

    })());

// The branches below need the activation gate to PASS, so they
// inject an allowlist - the same seam validateObservation
// provides. Production still reads SUPPORTED_DEPOSIT_NETWORKS,
// which H2 above proves is empty and refusing.
const ACTIVE = { networks: ["USDT_TRON"] };

check("H4 a timeout reports INDETERMINATE, not REFUSED - a " +
    "payment may now exist that we have never seen",
    await (async () => {

        const abort = new Error("aborted");
        abort.name = "AbortError";

        const result = await createPayment({
            network: "USDT_TRON",
            amountUnits: 25_000_000,
            orderId: "deposit-5001"
        }, {
            ...ACTIVE,
            env: envWith(),
            fetchImpl: () => Promise.reject(abort)
        });

        return result.outcome === CREATE_OUTCOME.INDETERMINATE &&
            result.retryable === false &&
            result.action === "LEAVE_INTENT_UNRESOLVED_FOR_REVIEW";

    })(),
    "the timeout branch must be reachable and must not retry");

check("H4b the provider is called EXACTLY ONCE on a timeout - no " +
    "retry can create a second address nobody is watching",
    await (async () => {

        let attempts = 0;

        const abort = new Error("aborted");
        abort.name = "AbortError";

        await createPayment({
            network: "USDT_TRON",
            amountUnits: 25_000_000,
            orderId: "deposit-5001"
        }, {
            ...ACTIVE,
            env: envWith(),
            fetchImpl: () => {
                attempts += 1;
                return Promise.reject(abort);
            }
        });

        return attempts === 1;

    })());

check("H4c a successful create returns the address and the " +
    "provider's payment id",
    await (async () => {

        const result = await createPayment({
            network: "USDT_TRON",
            amountUnits: 25_500_000,
            orderId: "deposit-5001"
        }, {
            ...ACTIVE,
            env: envWith(),
            fetchImpl: () => Promise.resolve({
                status: 201,
                json: () => Promise.resolve({
                    payment_id: "CP390-9001",
                    pay_address: "TXyz0000000000000000000000"
                })
            })
        });

        return result.outcome === CREATE_OUTCOME.CREATED &&
            result.paymentId === "CP390-9001" &&
            result.payCurrency === "usdttrc20" &&
            result.amountUnits === 25_500_000;

    })());

check("H4d the outbound amount is a DECIMAL built from the " +
    "digits - 25,500,000 units asks for 25.5, not 25500000",
    await (async () => {

        let sent = null;

        await createPayment({
            network: "USDT_TRON",
            amountUnits: 25_500_000,
            orderId: "deposit-5001"
        }, {
            ...ACTIVE,
            env: envWith(),
            fetchImpl: (url, init) => {
                sent = JSON.parse(init.body);
                return Promise.resolve({
                    status: 201,
                    json: () => Promise.resolve({
                        payment_id: "p", pay_address: "a"
                    })
                });
            }
        });

        // Step504: numeric amounts, lowercase price code,
        // pay_amount pinned to the same USDT figure.
        return sent.price_amount === 25.5 &&
            sent.pay_amount === 25.5 &&
            sent.price_currency === "usdt" &&
            sent.pay_currency === "usdttrc20";

    })(),
    "an outbound amount in the wrong denomination asks for the " +
    "wrong money");

check("H4e a whole amount carries no decimal point",
    await (async () => {

        let sent = null;

        await createPayment({
            network: "USDT_TRON",
            amountUnits: 25_000_000,
            orderId: "deposit-5001"
        }, {
            ...ACTIVE,
            env: envWith(),
            fetchImpl: (url, init) => {
                sent = JSON.parse(init.body);
                return Promise.resolve({
                    status: 201,
                    json: () => Promise.resolve({
                        payment_id: "p", pay_address: "a"
                    })
                });
            }
        });

        return sent.price_amount === 25;

    })());

check("H4f a response missing the address is INDETERMINATE, not " +
    "success - an unidentifiable create is as bad as a timeout",
    await (async () => {

        const result = await createPayment({
            network: "USDT_TRON",
            amountUnits: 25_000_000,
            orderId: "deposit-5001"
        }, {
            ...ACTIVE,
            env: envWith(),
            fetchImpl: () => Promise.resolve({
                status: 201,
                json: () => Promise.resolve({ payment_id: "p" })
            })
        });

        return result.outcome === CREATE_OUTCOME.INDETERMINATE;

    })());

check("H4g a below-minimum request never reaches the provider",
    await (async () => {

        let called = false;

        const result = await createPayment({
            network: "USDT_TRON",
            amountUnits: 1_000_000,
            orderId: "deposit-5001"
        }, {
            ...ACTIVE,
            env: envWith(),
            fetchImpl: () => {
                called = true;
                throw new Error("must not be reached");
            }
        });

        return called === false &&
            result.reason === AMOUNT_ERROR.BELOW_MINIMUM;

    })());

check("H4h the API key travels in the header and NOWHERE else",
    await (async () => {

        let seen = null;

        await createPayment({
            network: "USDT_TRON",
            amountUnits: 25_000_000,
            orderId: "deposit-5001"
        }, {
            ...ACTIVE,
            env: envWith(),
            fetchImpl: (url, init) => {
                seen = init;
                return Promise.resolve({
                    status: 201,
                    json: () => Promise.resolve({
                        payment_id: "p", pay_address: "a"
                    })
                });
            }
        });

        return seen.headers["x-api-key"] === "cp390-test-api-key" &&
            !seen.body.includes("cp390-test-api-key") &&
            !String(seen.signal).includes("cp390-test-api-key");

    })());

check("H5 the client never puts a credential in its result",
    await (async () => {

        const result = await createPayment({
            network: "USDT_TRON",
            amountUnits: 25_000_000,
            orderId: "x"
        }, { env: envWith(), fetchImpl: () => {
            throw new Error("unused");
        } });

        return !JSON.stringify(result)
            .includes("cp390-test-api-key");

    })());

// ============================================================
section("I. architecture guards");
// ============================================================

const providerFiles = fs.readdirSync(PROVIDER_DIR)
    .filter((name) => name.endsWith(".js"));

const providerSources = providerFiles.map((name) => ({
    name,
    source: read(`server/providers/nowpayments/${name}`)
}));

check("I1 the provider-neutral directory holds NO rail-named entry",
    fs.readdirSync(path.join(REPO_ROOT, "server/payments"))
        .every((entry) => !/nowpayment|cryptomus|oxapay/i
            .test(entry)),
    JSON.stringify(fs.readdirSync(
        path.join(REPO_ROOT, "server/payments"))
        .filter((entry) => /nowpayment/i.test(entry))));

// Scanned on EXECUTABLE source, not raw text. These files
// DISCUSS server/payments/signature.js at length - explaining why
// the two schemes are separate - and a raw scan would fire on that
// explanation. Same defect as I4 below, same fix.
check("I2 NOT ONE provider file imports the shared raw-byte " +
    "verifier - the two schemes stay separate",
    providerSources.every(({ source }) =>
        !/from\s+["'][^"']*payments\/signature\.js["']/
            .test(executable(source)) &&
        !/require\(\s*["'][^"']*payments\/signature\.js["']\s*\)/
            .test(executable(source))),
    providerSources
        .filter(({ source }) =>
            /payments\/signature\.js/.test(executable(source)))
        .map(({ name }) => name)
        .join(", "));

check("I2b and the scan is NON-VACUOUS - the provider directory " +
    "DOES have its own verifier, so there was something to find",
    providerFiles.includes("signature.js") &&
    providerSources.some(({ source }) =>
        /payments\/signature\.js/.test(source)));

check("I3 NO provider file imports a wallet, ledger, escrow or " +
    "database module - this rail cannot move money",
    providerSources.every(({ source }) =>
        !/(wallet|ledger|escrow|\bdb\b|database|pool\.query)/i
            .test(executable(source))),
    providerSources
        .filter(({ source }) => /(wallet|ledger|escrow|database)/i
            .test(executable(source)))
        .map(({ name }) => name)
        .join(", "));

check("I4 NO float money operation appears in any provider file",
    providerSources.every(({ source }) =>
        !/parseFloat|toFixed|Math\.(round|ceil|floor)/
            .test(executable(source))),
    providerSources
        .filter(({ source }) =>
            /parseFloat|toFixed|Math\.(round|ceil|floor)/
                .test(executable(source)))
        .map(({ name }) => name)
        .join(", "));

check("I5 and the scan is NON-VACUOUS - the comments DO name " +
    "those operations, so a naive scan would have fired",
    providerSources.some(({ source }) =>
        /parseFloat|toFixed|Math\.round/.test(source)),
    "the detector would pass even with no stripping, proving " +
    "nothing");

check("I6 the adapter reads the amount from the RAW LITERAL, not " +
    "from the parsed payload",
    /readAmountLiteral\(\s*text,\s*AMOUNT_FIELD\s*\)/
        .test(read("server/providers/nowpayments/adapter.js")));

// Also on executable source: config.js's comment quotes
// `NOWPAYMENTS_IPN_SECRET=" "` while explaining that whitespace is
// not a credential, and that explanation is not a credential
// either.
check("I7 no credential literal is assigned in any source file",
    providerSources.every(({ source }) =>
        !/NOWPAYMENTS_(IPN_SECRET|API_KEY)\s*[=:]\s*["'][^"']+["']/
            .test(executable(source))),
    providerSources
        .filter(({ source }) =>
            /NOWPAYMENTS_(IPN_SECRET|API_KEY)\s*[=:]\s*["'][^"']+["']/
                .test(executable(source)))
        .map(({ name }) => name)
        .join(", "));

check("I7b the credential names are READ from the environment, " +
    "never defaulted to a value",
    /env\[name\]/.test(read("server/providers/nowpayments/config.js")) &&
    !/\?\?\s*["'][A-Za-z0-9_-]{8,}["']/
        .test(executable(read(
            "server/providers/nowpayments/config.js"))));

check("I8 the unverified provider facts are DECLARED rather than " +
    "presented as established",
    UNVERIFIED_PROVIDER_FACTS.length === 6 &&
    UNVERIFIED_PROVIDER_FACTS.includes(
        "ACTUALLY_PAID_IS_DECIMAL_TOKENS"));

check("I9 CLIENT_FORBIDDEN_FIELDS is untouched - the adapter " +
    "complied with it rather than editing it",
    CLIENT_FORBIDDEN_FIELDS.length === 15);

check("I10 no provider file declares an express route - the IPN " +
    "ingress is NOT duplicated here",
    providerSources.every(({ source }) =>
        !/express\.Router|router\.(get|post|put|patch|delete)/
            .test(source)));

// ============================================================

console.log(
    `\n  ${passed} passed, ${failed} failed\n`
);

process.exitCode = failed === 0 ? 0 : 1;
