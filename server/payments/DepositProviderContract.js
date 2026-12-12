// ============================================================
// DEPOSIT PROVIDER CONTRACT - CP217
// ============================================================
//
// The provider-agnostic shape of an incoming deposit, and the
// receiving counterpart to PayoutProviderContract.
//
// ---- NO PROVIDER IS NAMED HERE ----
//
// No rail, no chain, no endpoint, no credential, no address. This
// file describes what ANY adapter must produce and what the server
// will refuse; it does not know who the adapter talks to. CP214
// records the provider and the network as unresolved P0s and
// CP217 does not resolve either.
//
// ---- THE THREE KINDS OF FACT ----
//
// The whole point of this file is that these never mix:
//
//   INTERNAL   what WE decided. The intent, the user, the amount
//              we are expecting. Minted by us, stored by us,
//              authoritative.
//
//   EXTERNAL   what the PROVIDER claims. Amounts, transaction
//              ids, networks, confirmation counts. A verified
//              signature proves the provider SENT these. It does
//              not make any of them true, and none of them may
//              become an internal fact without matching one.
//
//   SECURITY   how we know the claim came from the provider at
//              all, and whether we have seen it before.
//
// A field that moves from EXTERNAL to INTERNAL without an explicit
// comparison is how a deposit gets credited for the wrong amount,
// on the wrong chain, to the wrong person.
//
// ---- THE CLIENT APPEARS IN NONE OF THEM ----
//
// A player may REQUEST an intent. That is the entire extent of
// client authority over a deposit. A client cannot declare a
// payment confirmed, state an amount paid, choose a network, quote
// a transaction hash, mint a provider event or name a credited
// balance - and the forbidden list below is machine-readable so a
// test can prove it rather than a comment asserting it.

import {
    SUPPORTED_DEPOSIT_ASSET,
    SUPPORTED_DEPOSIT_NETWORKS,
    NETWORK_UNRESOLVED,
    isSupportedAsset,
    isSupportedNetwork
} from "../config/deposits.js";


/**
 * Facts the SERVER owns. Never read from a payload.
 *
 * Every one of these is either minted by us (depositIntentId),
 * derived from an authenticated session (userId), or written by us
 * at intent creation (expectedAsset, expectedNetwork,
 * expectedAmountUnits).
 */
export const INTERNAL_FIELDS = Object.freeze([
    "depositIntentId",
    "userId",
    "expectedAsset",
    "expectedNetwork",
    "expectedAmountUnits"
]);


/**
 * Facts the PROVIDER claims. Never authoritative on their own.
 *
 * `observed*` rather than plain names, deliberately. A field
 * called `amount` invites a reader to treat it as the amount; a
 * field called `observedAmountUnits` says out loud that somebody
 * else reported it.
 */
export const EXTERNAL_FIELDS = Object.freeze([
    "providerEventId",
    "externalTransactionId",
    "observedAsset",
    "observedNetwork",
    "observedAmountUnits",
    "confirmations",
    "finalised",
    "providerStatus"
]);


/** How we know the claim is the provider's, and is not a replay. */
export const SECURITY_FIELDS = Object.freeze([
    "providerId",
    "signatureVerified",
    "signedAtMs",
    "receivedAtMs",
    "replayOfEventId"
]);


/**
 * Fields a CLIENT may never supply, under any name.
 *
 * Written down rather than merely unhandled. An adapter added
 * later will be tempted to pass a request body straight through,
 * and this list is what a test checks it against.
 */
export const CLIENT_FORBIDDEN_FIELDS = Object.freeze([
    "confirmed",
    "status",
    "providerStatus",
    "amountPaid",
    "observedAmountUnits",
    "network",
    "observedNetwork",
    "txHash",
    "transactionHash",
    "externalTransactionId",
    "providerEventId",
    "credited",
    "balance",
    "userId",
    "walletId"
]);


/** Refusals. Stable strings, safe to log and safe on the wire. */
export const CONTRACT_ERROR = Object.freeze({
    NOT_AN_OBJECT: "NOT_AN_OBJECT",
    MISSING_PROVIDER_EVENT_ID: "MISSING_PROVIDER_EVENT_ID",
    MISSING_EXTERNAL_TRANSACTION_ID:
        "MISSING_EXTERNAL_TRANSACTION_ID",
    ASSET_UNSUPPORTED: "ASSET_UNSUPPORTED",
    NETWORK_UNSUPPORTED: "NETWORK_UNSUPPORTED",
    NETWORK_UNRESOLVED: "NETWORK_UNRESOLVED",
    AMOUNT_NOT_INTEGER_UNITS: "AMOUNT_NOT_INTEGER_UNITS",
    AMOUNT_NOT_POSITIVE: "AMOUNT_NOT_POSITIVE",
    AMOUNT_UNSAFE: "AMOUNT_UNSAFE",
    NOT_FINALISED: "NOT_FINALISED",
    SIGNATURE_NOT_VERIFIED: "SIGNATURE_NOT_VERIFIED",
    CLIENT_SUPPLIED_FIELD: "CLIENT_SUPPLIED_FIELD",
    AMOUNT_MISMATCH: "AMOUNT_MISMATCH",
    ASSET_MISMATCH: "ASSET_MISMATCH",
    NETWORK_MISMATCH: "NETWORK_MISMATCH"
});


const MAX_ID_LENGTH = 255;


/** Own, enumerable properties only. Never through a prototype. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;


/**
 * Reads an integer-units amount, or returns null.
 *
 * ---- WHY A STRING IS ACCEPTED AND A NUMBER IS SUSPECT ----
 *
 * pg returns BIGINT as a STRING past 2^53, and crypto rails
 * routinely quote amounts as decimal strings for the same reason.
 * Both forms arrive legitimately.
 *
 * What is refused is anything that could have LOST precision or
 * could be silently rounded before it got here: a float, a value
 * outside the safe-integer range, and - importantly - scientific
 * notation. `Number("1e21")` is a perfectly good number and a
 * catastrophic amount, so the string form is matched against
 * digits only rather than handed to the parser.
 *
 * Returns null, never 0. A missing amount and a zero amount are
 * different facts and money must not confuse them.
 */
export function readAmountUnits(value) {

    if (typeof value === "number") {

        // Number.isSafeInteger is false for floats, NaN, Infinity
        // and anything past 2^53 - all four in one test.
        return Number.isSafeInteger(value) ? value : null;

    }

    if (typeof value === "string") {

        const trimmed = value.trim();

        // Digits only, optional leading minus. No exponent, no
        // decimal point, no underscore, no hex, no whitespace in
        // the middle, no "+". A value this refuses is not a value
        // this rounds.
        if (!/^-?\d+$/.test(trimmed)) {
            return null;
        }

        // Compared as BigInt FIRST so a 30-digit string cannot be
        // squeezed through Number() before it is bounds-checked.
        const big = BigInt(trimmed);

        if (big > BigInt(Number.MAX_SAFE_INTEGER) ||
            big < BigInt(-Number.MAX_SAFE_INTEGER)) {
            return null;
        }

        return Number(big);

    }

    // BigInt is accepted on its own terms, bounded the same way.
    if (typeof value === "bigint") {

        if (value > BigInt(Number.MAX_SAFE_INTEGER) ||
            value < BigInt(-Number.MAX_SAFE_INTEGER)) {
            return null;
        }

        return Number(value);

    }

    return null;

}


/**
 * The amount rule, in one place.
 *
 * ---- WHY THIS IS SEPARATE FROM validateObservation ----
 *
 * The validator checks the network before the amount, and the
 * network allowlist is EMPTY, so every observation is refused for
 * its network and the amount branch is unreachable today. That
 * ordering is right - there is no point costing an amount for a
 * chain we do not accept - but it means the amount rule could rot
 * unnoticed behind a check that always fires first.
 *
 * Exported so the rule is asserted directly at its own boundary,
 * with the validator calling this same function rather than
 * carrying a second copy. One rule, two readers.
 */
export function checkAmountUnits(value) {

    const amount = readAmountUnits(value);

    if (amount === null) {
        return {
            valid: false,
            reason: CONTRACT_ERROR.AMOUNT_NOT_INTEGER_UNITS
        };
    }

    if (amount <= 0) {
        return {
            valid: false,
            reason: CONTRACT_ERROR.AMOUNT_NOT_POSITIVE
        };
    }

    return { valid: true, amount };

}


const usableId = (value) =>
    typeof value === "string" &&
    value.trim() !== "" &&
    value.trim().length <= MAX_ID_LENGTH;


/**
 * Validates one provider-reported deposit observation.
 *
 * Takes ONLY external and security facts. It deliberately cannot
 * see the intent: this function answers "is this a coherent,
 * authentic, creditable-shaped claim", and "is it the payment we
 * were expecting" is a separate question answered by
 * matchesIntent() below, against a row that has been locked.
 *
 * Splitting them is what stops an adapter from being able to
 * satisfy both at once out of one payload.
 *
 * @returns {{valid: boolean, reason?: string, observation?: object}}
 */
export function validateObservation(input, {
    networks = SUPPORTED_DEPOSIT_NETWORKS
} = {}) {

    if (!input || typeof input !== "object" || Array.isArray(input)) {
        return { valid: false, reason: CONTRACT_ERROR.NOT_AN_OBJECT };
    }

    // ---- SECURITY FIRST ----
    //
    // Ahead of every field check, because an unauthenticated
    // payload's contents are not worth validating. Reporting
    // "your amount is malformed" to an unsigned caller would also
    // be an oracle.
    if (own(input, "signatureVerified") !== true) {
        return {
            valid: false,
            reason: CONTRACT_ERROR.SIGNATURE_NOT_VERIFIED
        };
    }

    // ---- NOTHING A CLIENT COULD HAVE PUT HERE ----
    //
    // An adapter that forwards a request body would trip this.
    // Checked on OWN properties so a prototype cannot smuggle one
    // in, and reported without naming the value.
    for (const field of CLIENT_FORBIDDEN_FIELDS) {

        if (own(input, "clientSupplied") &&
            own(input.clientSupplied, field) !== undefined) {

            return {
                valid: false,
                reason: CONTRACT_ERROR.CLIENT_SUPPLIED_FIELD,
                field
            };

        }

    }

    if (!usableId(own(input, "providerEventId"))) {
        return {
            valid: false,
            reason: CONTRACT_ERROR.MISSING_PROVIDER_EVENT_ID
        };
    }

    if (!usableId(own(input, "externalTransactionId"))) {
        return {
            valid: false,
            reason: CONTRACT_ERROR.MISSING_EXTERNAL_TRANSACTION_ID
        };
    }

    if (!isSupportedAsset(own(input, "observedAsset"))) {
        return {
            valid: false,
            reason: CONTRACT_ERROR.ASSET_UNSUPPORTED
        };
    }

    // ---- THE NETWORK BOUNDARY ----
    //
    // The allowlist in config/deposits.js is EMPTY while no
    // network has been chosen, so this refuses every deposit
    // today. That is the intended posture, not a gap: a rail that
    // has not been selected cannot have an approved chain, and
    // accepting an arbitrary string here is exactly how a deposit
    // gets credited for funds that landed somewhere nobody
    // controls.
    const network = own(input, "observedNetwork");

    if (network === NETWORK_UNRESOLVED) {
        return {
            valid: false,
            reason: CONTRACT_ERROR.NETWORK_UNRESOLVED
        };
    }

    if (!isSupportedNetwork(network, networks)) {
        return {
            valid: false,
            reason: CONTRACT_ERROR.NETWORK_UNSUPPORTED
        };
    }

    // The shared rule, not a second copy of it.
    const money = checkAmountUnits(own(input, "observedAmountUnits"));

    if (!money.valid) {
        return { valid: false, reason: money.reason };
    }

    const amount = money.amount;

    // ---- FINALITY IS REQUIRED, NOT INFERRED ----
    //
    // An unfinalised deposit is a deposit that can still be
    // reorganised away. The adapter must say so explicitly;
    // absence is refused rather than assumed finalised, because
    // the assumption that costs money is the optimistic one.
    if (own(input, "finalised") !== true) {
        return { valid: false, reason: CONTRACT_ERROR.NOT_FINALISED };
    }

    return {
        valid: true,
        observation: Object.freeze({
            providerEventId:
                String(own(input, "providerEventId")).trim(),
            externalTransactionId:
                String(own(input, "externalTransactionId")).trim(),
            observedAsset: SUPPORTED_DEPOSIT_ASSET,
            observedNetwork: String(network).trim().toUpperCase(),
            observedAmountUnits: amount,
            finalised: true
        })
    };

}


/**
 * Does an authenticated observation match the intent it quotes?
 *
 * The one place an EXTERNAL fact is allowed to be compared with an
 * INTERNAL one - and it compares, it never copies. The credited
 * figure is always the intent's, never the observation's; this
 * function only decides whether they agree.
 *
 * Amounts are compared as BigInt so two different values past
 * 2^53 cannot be made equal by rounding.
 *
 * @param {object} observation from validateObservation
 * @param {object} intent the locked deposit_intents row
 */
export function matchesIntent(observation, intent) {

    if (!observation || !intent) {
        return { match: false, reason: CONTRACT_ERROR.NOT_AN_OBJECT };
    }

    const expectedAsset = own(intent, "currency");

    if (String(observation.observedAsset) !==
        String(expectedAsset)) {
        return { match: false, reason: CONTRACT_ERROR.ASSET_MISMATCH };
    }

    // The intent's own network, when the schema carries one. Until
    // migration 019 adds the column (see docs/CP217) an intent has
    // no network of its own, and the observation has already been
    // checked against the allowlist - which is empty, so this
    // branch is unreachable today and is written for the day it
    // is not.
    const expectedNetwork = own(intent, "network");

    if (expectedNetwork !== undefined && expectedNetwork !== null &&
        String(observation.observedNetwork) !==
            String(expectedNetwork).trim().toUpperCase()) {

        return {
            match: false,
            reason: CONTRACT_ERROR.NETWORK_MISMATCH
        };

    }

    const expected = readAmountUnits(own(intent, "amount"));

    if (expected === null) {
        return { match: false, reason: CONTRACT_ERROR.AMOUNT_UNSAFE };
    }

    if (BigInt(observation.observedAmountUnits) !==
        BigInt(expected)) {
        return {
            match: false,
            reason: CONTRACT_ERROR.AMOUNT_MISMATCH
        };
    }

    return { match: true, reason: null };

}


/**
 * The adapter interface a real rail must implement.
 *
 * Documented as data rather than prose so a future adapter can be
 * checked against it mechanically, exactly as
 * PayoutProviderContract does for the sending side.
 *
 * No implementation is provided and none is imported. There is no
 * adapter in this repository.
 */
export const DEPOSIT_ADAPTER_INTERFACE = Object.freeze({
    name: "DepositProviderAdapter",

    methods: Object.freeze([
        // (rawBody: Buffer, headers: object) => boolean
        // Must verify over the EXACT bytes received. Must be
        // timing-safe. Must not parse before verifying.
        "verify",

        // (rawBody: Buffer) => observation
        // Must produce only EXTERNAL_FIELDS. Must not invent a
        // userId, an intent or a credited amount.
        "normalise",

        // () => { asset, network }
        // The rail's own answer, checked against the allowlist.
        "capability"
    ]),

    mustNotProvide: CLIENT_FORBIDDEN_FIELDS
});


export default validateObservation;
