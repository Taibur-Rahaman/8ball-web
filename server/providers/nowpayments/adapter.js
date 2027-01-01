// ============================================================
// NOWPAYMENTS DEPOSIT ADAPTER (CP390)
// ============================================================
//
// The implementation of DEPOSIT_ADAPTER_INTERFACE for
// NOWPayments: verify, normalise, capability.
//
//     raw bytes -> verify -> normalise -> observation
//                                             |
//                      DepositProviderContract.validateObservation
//
// ---- THIS MODULE MOVES NO MONEY ----
//
// It imports no wallet module, no ledger module, no escrow and no
// database client. It cannot update a balance, write a
// transaction row or mark anything CREDITED. It turns bytes into
// a set of CLAIMS and hands them to the contract, which is the
// only thing entitled to call them valid. The route comment in
// payments.routes.js makes the same promise about itself, and it
// is kept the same way: by importing nothing that could break it.
//
// ---- IT INVENTS NO userId, INTENT OR CREDITED AMOUNT ----
//
// DEPOSIT_ADAPTER_INTERFACE requires normalise() to "produce only
// EXTERNAL_FIELDS" and to "not invent a userId, an intent or a
// credited amount." PaymentEventIngestion states the reason at
// its line 108: "There is no safe provider-to-user mapping in
// this repository... anyone able to produce a valid signature
// could otherwise nominate the payee, and an event that names its
// own beneficiary is one credit path away from being a way to
// mint money into a chosen account."
//
// So the observation carries EXTERNAL_FIELDS and nothing else.
// Correlating a payment with a player is the job of
// matchesIntent() against a locked deposit_intents row, and that
// comparison "compares, it never copies."
//
// ============================================================
// ONE DOCUMENTED DEVIATION FROM THE INTERFACE
// ============================================================
//
// DEPOSIT_ADAPTER_INTERFACE says of verify():
//
//     "Must verify over the EXACT bytes received. Must be
//      timing-safe. Must not parse before verifying."
//
// NOWPayments CANNOT satisfy the third clause, and no
// implementation choice here can change that. Its IPN signature
// is HMAC-SHA512 over key-SORTED, RE-SERIALISED JSON - so
// producing the signed message requires parsing the body first.
// CP184:252 records the scheme ("NOWPayments HMAC-SHA512 over
// key-sorted JSON") and CP388 §5 independently confirmed it.
// Parsing is intrinsic to the provider's design, not a shortcut
// taken here.
//
// What is preserved is the property the clause exists to protect.
// The danger it guards against is the PARSED form becoming "the
// thing in hand at the moment of the decision", so that a server
// verifies something other than what it received. Here:
//
//   * verify() and normalise() both take the SAME immutable raw
//     Buffer, and neither accepts a parsed object from a caller.
//   * normalise() re-reads those bytes rather than receiving a
//     parse from verify(), so there is no parsed object living
//     between the two steps that could be substituted.
//   * the amount is read from the raw TEXT, not from the parse,
//     so the figure that becomes money comes from the bytes that
//     were signed.
//
// The first and second clauses - exact bytes, timing-safe - are
// met in full. The deviation is on the third and is reported in
// CP390's report rather than absorbed quietly.

import {
    verifyNowPaymentsIpn
} from "./signature.js";
import {
    IPN_SIGNATURE_HEADER,
    PROVIDER_ID,
    ipnSecret
} from "./config.js";
import {
    networkForPayCurrency
} from "./networks.js";
import {
    DISPOSITION,
    dispositionFor,
    isCreditable
} from "./status.js";
import {
    checkDepositMinimum,
    decimalTokensToUnits,
    readAmountLiteral
} from "./amount.js";
// CP397: canonical vocabulary, not the bidirectional registry.
// See networks.js for why.
import {
    NETWORK_UNRESOLVED
} from "../../network/CanonicalNetworkDefinitions.js";


/** Refusals. Stable strings, safe to log and safe on the wire. */
export const ADAPTER_ERROR = Object.freeze({
    NOT_RAW_BYTES: "NOT_RAW_BYTES",
    MALFORMED_JSON: "MALFORMED_JSON",
    NOT_AN_OBJECT: "NOT_AN_OBJECT",
    MISSING_PAYMENT_ID: "MISSING_PAYMENT_ID",
    MISSING_STATUS: "MISSING_STATUS",
    MISSING_ORDER_ID: "MISSING_ORDER_ID"
});


/**
 * The field the amount is read from.
 *
 * `actually_paid`, not `pay_amount` or `price_amount`.
 *
 * CP387's business decision is explicit - "credit actual received
 * amount only" - and the reason is that the other two are what
 * was ASKED for. A payment that under-pays still reports the
 * requested figure in pay_amount, so crediting that would credit
 * money that did not arrive. Named as a constant because this is
 * the single most consequential field choice in the adapter.
 */
export const AMOUNT_FIELD = "actually_paid";


/** Own, enumerable properties only. Never inherited. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;


/**
 * A header value, found case-insensitively.
 *
 * Accepts an Express request's `headers` object or a plain one.
 * HTTP header names are case-insensitive by specification; Node
 * lower-cases them, but a test or a proxy may not, and a
 * signature that is present but not found would be reported as a
 * missing signature - a confusing refusal for a correct sender.
 */
function headerValue(headers, name) {

    if (!headers || typeof headers !== "object") {
        return undefined;
    }

    const wanted = name.toLowerCase();

    const direct = own(headers, wanted);

    if (typeof direct === "string") {
        return direct;
    }

    for (const key of Object.keys(headers)) {

        if (key.toLowerCase() === wanted) {

            const value = headers[key];

            // A repeated header arrives as an array. Two
            // signatures is not one signature, so it is refused
            // rather than resolved by picking one.
            return typeof value === "string" ? value : undefined;

        }

    }

    return undefined;

}


/**
 * Non-empty trimmed string, or null.
 *
 * Mirrors the usableId() shape DepositProviderContract applies to
 * identifiers, so a value this adapter passes on is one the
 * contract will also accept rather than refuse a step later.
 */
function usableString(value) {

    if (typeof value === "string") {

        const trimmed = value.trim();

        return trimmed === "" ? null : trimmed;

    }

    // A provider that sends a numeric id is sending an id. It is
    // stringified rather than refused, but only when it is a
    // finite number - NaN and Infinity are not identifiers.
    if (typeof value === "number" && Number.isFinite(value)) {
        return String(value);
    }

    if (typeof value === "bigint") {
        return value.toString();
    }

    return null;

}


/**
 * Does this IPN carry a valid NOWPayments signature?
 *
 * @param {Buffer} rawBody the exact bytes received
 * @param {object} headers the request headers
 * @returns {boolean}
 *
 * ---- A MISSING SECRET THROWS ----
 *
 * Deliberately not `false`. CP389 settled this and signature.js
 * takes the same position: a deployment with no secret would
 * otherwise reject every genuine IPN and look exactly like an
 * attack in the logs, when the fault is one absent environment
 * variable. The secret is checked inside verifyNowPaymentsIpn()
 * BEFORE any attacker-supplied value, so a malformed header
 * cannot mask the misconfiguration.
 *
 * Everything else - wrong signature, absent header, unparseable
 * body, non-Buffer input - is `false`.
 */
export function verify(rawBody, headers, env = process.env) {

    const signature = headerValue(headers, IPN_SIGNATURE_HEADER);

    // Read before the Buffer check so a misconfigured deployment
    // throws regardless of what arrived.
    const secret = ipnSecret(env);

    if (!Buffer.isBuffer(rawBody)) {

        // Still routed through the verifier so the missing-secret
        // throw happens here too, rather than a non-Buffer body
        // quietly returning false on a deployment that is also
        // misconfigured. Order matters: configuration faults must
        // not be hidden by payload faults.
        return verifyNowPaymentsIpn(null, signature, secret);

    }

    let payload;

    try {

        payload = JSON.parse(rawBody.toString("utf8"));

    } catch {

        // Unparseable bytes cannot be canonicalised, so no
        // signature over them can be reproduced. This is an
        // authentication failure, not a payload one: nobody has
        // vouched for these bytes.
        //
        // The secret is still checked first, by passing a value
        // the verifier will reject only AFTER its own secret
        // guard.
        return verifyNowPaymentsIpn(null, signature, secret);

    }

    return verifyNowPaymentsIpn(payload, signature, secret);

}


/**
 * The provider's claims, as EXTERNAL_FIELDS and nothing else.
 *
 * @param {Buffer} rawBody the exact bytes received
 * @returns {{valid: boolean, reason?: string, observation?: object}}
 *
 * ---- SHAPE DEVIATION, STATED ----
 *
 * The interface writes this as `(rawBody) => observation`. It
 * returns a RESULT OBJECT instead, because a refusal needs a
 * stable reason and the alternative is a throw per malformed
 * field. Every validator in server/payments returns
 * `{valid, reason}` - validateObservation, checkAmountUnits,
 * validateEnvelope, checkNetwork - so this follows the
 * repository's convention rather than the interface's shorthand.
 * The observation inside is exactly what the interface describes.
 *
 * ---- providerEventId IS DERIVED, AND WHY ----
 *
 * NOWPayments documents NO per-event identifier. `payment_id`
 * identifies the PAYMENT, and one payment emits several IPNs as
 * it moves - confirming, then sending, then finished - all
 * carrying the same payment_id. Using it alone as the event
 * identity would make a status TRANSITION look like a duplicate
 * and the second IPN would be discarded, so the payment would
 * never be seen to finish.
 *
 * So the event identity is the composite
 * `<payment_id>:<payment_status>`:
 *
 *   * a genuine REDELIVERY of the same status collides, and is
 *     correctly treated as a duplicate - which is what makes the
 *     IPN endpoint idempotent;
 *   * a real TRANSITION does not collide, and is recorded as the
 *     new event it is.
 *
 * This is a construction, not a provider guarantee. CP183 records
 * the underlying gap - "`unique_external_id` not documented as an
 * idempotency key; no lookup by our id" - and CP388 §9 required
 * that it not be assumed away. It is written down here so a
 * future checkpoint can replace it the moment the provider
 * documents something better.
 */
export function normalise(rawBody) {

    if (!Buffer.isBuffer(rawBody)) {
        return { valid: false, reason: ADAPTER_ERROR.NOT_RAW_BYTES };
    }

    const text = rawBody.toString("utf8");

    let payload;

    try {

        payload = JSON.parse(text);

    } catch {

        return { valid: false, reason: ADAPTER_ERROR.MALFORMED_JSON };

    }

    if (!payload || typeof payload !== "object" ||
        Array.isArray(payload)) {

        return { valid: false, reason: ADAPTER_ERROR.NOT_AN_OBJECT };

    }

    const paymentId = usableString(own(payload, "payment_id"));

    if (paymentId === null) {
        return {
            valid: false, reason: ADAPTER_ERROR.MISSING_PAYMENT_ID
        };
    }

    const status = usableString(own(payload, "payment_status"));

    if (status === null) {
        return {
            valid: false, reason: ADAPTER_ERROR.MISSING_STATUS
        };
    }

    const providerStatus = status.toLowerCase();

    // ---- THE AMOUNT, FROM THE BYTES ----
    //
    // Read as literal text out of the raw body rather than from
    // `payload`, because JSON.parse has already turned a decimal
    // into a float and 10.1 is no longer 10.1. See amount.js.
    const literal = readAmountLiteral(text, AMOUNT_FIELD);

    if (!literal.ok) {
        return { valid: false, reason: literal.reason };
    }

    let money = decimalTokensToUnits(literal.literal);

    if (!money.valid) {
        return { valid: false, reason: money.reason };
    }

    // Step504: a "waiting" IPN carries actually_paid 0. The
    // envelope amount must be positive or ingestion refuses
    // the event (400) and the provider retries a notice we
    // simply needed to acknowledge. For a NON-final status
    // only, fall back to pay_amount (the expected figure);
    // finalised stays false, so nothing can credit from it,
    // and the finished IPN promotes the row with the real
    // actually_paid amount.
    if (money.units === 0 && !isCreditable(providerStatus)) {
        const expected = readAmountLiteral(text, "pay_amount");
        if (expected.ok) {
            const expectedMoney =
                decimalTokensToUnits(expected.literal);
            if (expectedMoney.valid && expectedMoney.units > 0) {
                money = expectedMoney;
            }
        }
    }

    // ---- ASSET AND NETWORK COME FROM DIFFERENT FIELDS ----
    //
    // `price_currency` names the ASSET ("USDT"). `pay_currency`
    // names the asset AND the chain in one provider-specific code
    // ("usdttrc20"), which is translated by the written table in
    // networks.js and never by string surgery - "TRC20" is a token
    // standard and NetworkRegistry refuses it.
    const observedAsset =
        usableString(own(payload, "price_currency")) ?? "";

    const observedNetwork = networkForPayCurrency(
        own(payload, "pay_currency"));

    return {
        valid: true,

        // EXACTLY EXTERNAL_FIELDS. No userId, no depositIntentId,
        // no expected* field, no credited amount, no balance.
        // DepositAdapterComplianceTest asserts this key set.
        observation: Object.freeze({
            providerEventId: `${paymentId}:${providerStatus}`,
            externalTransactionId: paymentId,
            observedAsset: observedAsset.toUpperCase(),
            observedNetwork,
            observedAmountUnits: money.units,

            // NOT INVENTED. NOWPayments' IPN is not documented to
            // carry a confirmation count, and a plausible-looking
            // zero would be a fabricated measurement. The contract
            // does not read this field; finality comes from the
            // status, explicitly, which is the fail-closed source.
            confirmations: null,

            finalised: isCreditable(providerStatus),
            providerStatus
        }),

        // Alongside the observation, never inside it: these are
        // this platform's own reading, not the provider's claims,
        // and EXTERNAL_FIELDS must stay uncontaminated.
        disposition: dispositionFor(providerStatus)
    };

}


/**
 * The rail's own answer about what it can take.
 *
 * ---- WHY THE NETWORK IS UNRESOLVED ----
 *
 * Not a placeholder. No network has been selected:
 * SUPPORTED_DEPOSIT_NETWORKS is Object.freeze([]) and
 * CP390 requires it stay that way. The honest answer to "which
 * chain does this rail accept" is therefore "none has been
 * established", and NETWORK_UNRESOLVED is the sentinel this
 * codebase uses for exactly that - distinct from null and from
 * any chain name so it "must be impossible to pass an unresolved
 * network into a comparison and have it quietly equal a missing
 * field."
 *
 * DepositProviderContract checks NETWORK_UNRESOLVED first and
 * refuses it with its own reason, so this rail is inert until a
 * network is activated. That is the fail-closed posture, reached
 * by the existing design rather than by new code.
 */
export function capability() {

    return Object.freeze({
        asset: "USDT",
        network: NETWORK_UNRESOLVED
    });

}


/**
 * Platform policy on an already-normalised observation.
 *
 * Separate from normalise() and separate from the contract.
 * Normalisation asks "what did the provider say"; the contract
 * asks "is that a well-formed, supported, finalised claim"; this
 * asks "does it clear our commercial floor". CP380's rule keeps
 * the third out of the first two: business limits do not belong
 * inside the money parser.
 */
export function checkPolicy(observation) {

    if (!observation || typeof observation !== "object") {
        return { valid: false, reason: ADAPTER_ERROR.NOT_AN_OBJECT };
    }

    return checkDepositMinimum(
        own(observation, "observedAmountUnits"));

}


/**
 * The provider-neutral envelope, for the shared ingestion seam.
 *
 * @param {Buffer} rawBody the exact bytes received
 * @returns {{valid: boolean, reason?: string, envelope?: object,
 *            providerFacts?: object, disposition?: string}}
 *
 * ---- WHY THIS EXISTS, AND WHAT IT REFUSES TO DO ----
 *
 * PaymentEventIngestion.validateEnvelope() defines the only shape
 * this platform records, and it is deliberately not NOWPayments'
 * shape. A NOWPayments IPN names its fields `payment_id`,
 * `actually_paid` and `pay_currency`; the envelope names them
 * `externalId`, `amount` and `network`. NOT ONE name overlaps.
 *
 * So this function is the translation, and it is the ONLY place a
 * provider field name may appear on the way in. Nothing downstream
 * of here sees a NOWPayments name. The route passes the result of
 * this function to ingestPaymentEvent and never the parsed IPN.
 *
 * ---- order_id IS THE CORRELATION ANCHOR ----
 *
 * `reference` carries `order_id`, which is OUR identifier, created
 * by this platform when the deposit intent was opened.
 *
 * Nothing else in the IPN is allowed to select a beneficiary. Not
 * a user id, not an email, not metadata - validateEnvelope's own
 * note explains why: "anyone able to produce a valid signature
 * could otherwise nominate the payee, and an event that names its
 * own beneficiary is one credit path away from being a way to mint
 * money into a chosen account."
 *
 * The reference is recorded, NOT resolved. Resolution happens in
 * the credit transaction under a row lock, because "doing it here
 * would be a check whose answer could change before the money
 * moved."
 *
 * ---- WHY SOME PROVIDER FACTS DO NOT TRAVEL ----
 *
 * `pay_address` and the payin transaction hash have no field in
 * the envelope contract, and CP391 §6 says to populate only what
 * the contract defines. They are returned ALONGSIDE the envelope
 * as `providerFacts` so the boundary loses nothing and an operator
 * can be shown them, but they are not passed to ingestion and
 * they are not invented into columns that do not exist.
 */
export function toEnvelope(rawBody) {

    const result = normalise(rawBody);

    if (!result.valid) {
        return result;
    }

    // Safe: normalise() already proved these bytes parse to an
    // object. Re-read rather than threaded through, so there is
    // one parse path and one amount reader.
    const payload = JSON.parse(rawBody.toString("utf8"));

    const orderId = usableString(own(payload, "order_id"));

    if (orderId === null) {
        return {
            valid: false, reason: ADAPTER_ERROR.MISSING_ORDER_ID
        };
    }

    const observation = result.observation;

    return {
        valid: true,

        // EXACTLY the fields validateEnvelope() defines.
        envelope: Object.freeze({
            provider: PROVIDER_ID,
            externalId: observation.externalTransactionId,
            amount: observation.observedAmountUnits,
            currency: observation.observedAsset,
            reference: orderId,
            network: observation.observedNetwork,
            providerEventId: observation.providerEventId,
            finalised: observation.finalised
        }),

        // Preserved, but NOT sent downstream. See header.
        providerFacts: Object.freeze({
            payAddress:
                usableString(own(payload, "pay_address")) ?? null,
            payinHash:
                usableString(own(payload, "payin_hash")) ?? null,
            outcomeAmount:
                usableString(own(payload, "outcome_amount")) ?? null
        }),

        disposition: result.disposition
    };

}


/**
 * The adapter, in the shape DEPOSIT_ADAPTER_INTERFACE declares.
 *
 * Exported as one object so a test can check it against the
 * interface mechanically - which is why the interface was
 * "documented as data rather than prose" in the first place.
 */
export const nowPaymentsDepositAdapter = Object.freeze({
    providerId: PROVIDER_ID,
    verify,
    normalise,
    capability,

    // Beyond the declared interface. The interface describes the
    // CONTRACT boundary (observation); this is the INGESTION
    // boundary (envelope), which the interface predates.
    toEnvelope
});


export default nowPaymentsDepositAdapter;
