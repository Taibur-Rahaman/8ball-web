// ============================================================
// NOWPAYMENTS AMOUNT CONVERSION (CP390)
// ============================================================
//
// Turning a provider-reported token quantity into the integer
// minor units this platform stores, losslessly or not at all.
//
// ---- WHY THIS IS NOT A ONE-LINER ----
//
// CP374 recorded the defect class this module exists to prevent:
// a wrong amount/decimals mapping is a money bug that EVERY test
// in this repository would pass, because no test can know the
// provider's denomination. CP376 added that the scale is per
// asset and per network. So the conversion is written out, its
// assumption is named, and it refuses rather than guesses.
//
// ---- NO FLOAT, ANYWHERE ----
//
// No parseFloat. No toFixed. No Math.round, ceil or floor. The
// three money files in server/payments each state "Integer minor
// units, matching wallets exactly. No float", and this module
// holds the same line: digits are manipulated as TEXT and then
// as BigInt, and a Number appears only at the very end, after a
// bounds check proves it is exactly representable.
//
// ---- WHY THE LITERAL IS READ FROM THE RAW BYTES ----
//
// This is the part that matters most.
//
// NOWPayments sends `actually_paid` as a JSON NUMBER. By the time
// JSON.parse() has run, 10.1 is already 10.0999999999999996447...
// - the damage is done inside the parser, before any code here
// could see it, and no amount of careful arithmetic afterwards
// can recover the digits the sender actually wrote.
//
// So readAmountLiteral() takes the RAW BODY TEXT and extracts the
// exact characters between the colon and the delimiter. That is
// also why DEPOSIT_ADAPTER_INTERFACE declares
// `normalise(rawBody: Buffer)` rather than handing the adapter a
// parsed object: the bytes are the only lossless source, and the
// interface was written to keep them available.

import { UNITS_PER_USDT } from "../../config/stakes.js";


/** Refusals. Stable strings, safe to log and safe on the wire. */
export const AMOUNT_ERROR = Object.freeze({
    NOT_PRESENT: "AMOUNT_NOT_PRESENT",
    AMBIGUOUS: "AMOUNT_AMBIGUOUS",
    NOT_A_DECIMAL: "AMOUNT_NOT_A_DECIMAL",
    EXPONENT_NOTATION: "AMOUNT_EXPONENT_NOTATION",
    NEGATIVE: "AMOUNT_NEGATIVE",
    PRECISION_EXCEEDED: "AMOUNT_PRECISION_EXCEEDED",
    UNSAFE: "AMOUNT_UNSAFE",
    BELOW_MINIMUM: "DEPOSIT_BELOW_MINIMUM"
});


/**
 * How many decimal places one unit represents.
 *
 * DERIVED from UNITS_PER_USDT rather than written as 6, so the
 * two can never drift. If somebody changes UNITS_PER_USDT to
 * 1e8, this follows; a hard-coded 6 would silently start
 * under-crediting by a factor of a hundred.
 *
 * Computed on the decimal TEXT of the constant, and the shape is
 * asserted: a scale that is not a power of ten has no decimal
 * place count, and guessing one would be exactly the CP374 error.
 */
const SCALE_TEXT = String(UNITS_PER_USDT);

if (!/^10*$/.test(SCALE_TEXT)) {

    throw new Error(
        "UNITS_PER_USDT must be a power of ten for a decimal " +
        "place count to exist. NOWPayments amount conversion " +
        "cannot proceed against a non-decimal scale."
    );

}

export const DECIMALS = SCALE_TEXT.length - 1;


/**
 * The platform deposit minimum, as a business decision.
 *
 * CP387's business decisions state "PLATFORM MINIMUM 10 USDT".
 * That is a supplied value, not one chosen here - CP377's rule
 * was "do not choose numerical values", and this one arrived with
 * the brief.
 *
 * Expressed in USDT and multiplied by the shared scale, so the
 * unit figure is derived rather than transcribed. 10 * 1_000_000
 * = 10_000_000, which is what CP390 names.
 */
export const DEPOSIT_MINIMUM_USDT = 10;

export const DEPOSIT_MINIMUM_UNITS =
    DEPOSIT_MINIMUM_USDT * UNITS_PER_USDT;


/**
 * The exact decimal text of one key, read from the raw body.
 *
 * Returns { ok: true, literal } or { ok: false, reason }.
 *
 * ---- WHY A REGEX OVER THE TEXT AND NOT A PARSE ----
 *
 * A parse is the thing being avoided. This looks for the key as a
 * JSON string followed by a colon and a numeric or quoted
 * literal, and hands back the characters verbatim.
 *
 * ---- WHY A SECOND OCCURRENCE IS REFUSED ----
 *
 * `{"actually_paid":10,"actually_paid":99}` is legal JSON and
 * JSON.parse() keeps the LAST value. A sender who can get two
 * copies past a signature check should not also get to pick which
 * one this platform reads, so two occurrences is a refusal rather
 * than a choice.
 */
export function readAmountLiteral(rawText, key) {

    if (typeof rawText !== "string" || typeof key !== "string") {
        return { ok: false, reason: AMOUNT_ERROR.NOT_PRESENT };
    }

    // The key, as JSON would write it, then optional whitespace,
    // a colon, optional whitespace, then the value - either a
    // bare number or a quoted decimal string. Providers have been
    // known to switch between the two across API versions, so both
    // are read, and both are read as TEXT.
    const pattern = new RegExp(
        `"${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"` +
        "\\s*:\\s*(?:\"([^\"]*)\"|([^,}\\s]+))",
        "g"
    );

    const found = [];
    let match = pattern.exec(rawText);

    while (match !== null) {
        found.push(match[1] !== undefined ? match[1] : match[2]);
        match = pattern.exec(rawText);
    }

    if (found.length === 0) {
        return { ok: false, reason: AMOUNT_ERROR.NOT_PRESENT };
    }

    if (found.length > 1) {
        return { ok: false, reason: AMOUNT_ERROR.AMBIGUOUS };
    }

    return { ok: true, literal: String(found[0]).trim() };

}


/**
 * A decimal token quantity as integer minor units.
 *
 * Returns { valid: true, units } or { valid: false, reason }.
 *
 * ---- THE NAMED ASSUMPTION ----
 *
 * The input is read as a DECIMAL TOKEN QUANTITY: "10.5" means
 * ten and a half USDT, and becomes 10_500_000 units. It is NOT
 * read as a minor-unit integer.
 *
 * This is UNVERIFIED - see config.js's
 * UNVERIFIED_PROVIDER_FACTS. It is stated here, asserted in the
 * test matrix, and confined to this one function, so confirming
 * or correcting it is a single-site change rather than a hunt.
 *
 * ---- WHY EXCESS PRECISION IS REFUSED, NOT ROUNDED ----
 *
 * A quantity with more decimal places than the ledger can hold
 * cannot be stored without discarding value. Rounding down
 * steals from the player; rounding up credits money that never
 * arrived; rounding to nearest does one or the other depending on
 * the digit. There is no correct rounding, so there is no
 * rounding: the deposit is refused and a human looks at it. That
 * also honours CP390's prohibition on Math.round, ceil and floor
 * for money, which exists for this reason rather than as a style
 * rule.
 *
 * Trailing zeros are NOT excess precision - "10.5000000" carries
 * no more information than "10.5" and converts exactly.
 */
export function decimalTokensToUnits(value) {

    let text;

    if (typeof value === "string") {

        text = value.trim();

    } else if (typeof value === "number") {

        // A non-integer Number has already been through a float
        // and its digits can no longer be trusted. An integer
        // Number is exact, so it is accepted.
        //
        // This is the lossy path the raw-literal reader exists to
        // avoid; it is permitted only where it cannot lose
        // anything.
        if (!Number.isFinite(value)) {
            return {
                valid: false, reason: AMOUNT_ERROR.NOT_A_DECIMAL
            };
        }

        if (!Number.isSafeInteger(value)) {
            return {
                valid: false,
                reason: Number.isInteger(value)
                    ? AMOUNT_ERROR.UNSAFE
                    : AMOUNT_ERROR.PRECISION_EXCEEDED
            };
        }

        text = String(value);

    } else if (typeof value === "bigint") {

        text = value.toString();

    } else {

        return { valid: false, reason: AMOUNT_ERROR.NOT_A_DECIMAL };

    }

    if (text === "") {
        return { valid: false, reason: AMOUNT_ERROR.NOT_A_DECIMAL };
    }

    // Refused rather than interpreted. "1e7" is a legal JSON
    // number and a perfectly plausible way for a provider to
    // express ten million, but deciding which it meant is a guess,
    // and a guess here is a wrong balance.
    if (/[eE]/.test(text)) {
        return {
            valid: false, reason: AMOUNT_ERROR.EXPONENT_NOTATION
        };
    }

    if (text.startsWith("-")) {
        return { valid: false, reason: AMOUNT_ERROR.NEGATIVE };
    }

    // Digits, optionally one point, digits. No leading plus, no
    // spaces, no thousands separators, no bare "." and no ".5" or
    // "5." - a shape nobody wrote down is a shape two readers
    // disagree about.
    const shape = /^(\d+)(?:\.(\d+))?$/.exec(text);

    if (shape === null) {
        return { valid: false, reason: AMOUNT_ERROR.NOT_A_DECIMAL };
    }

    const whole = shape[1];
    let fraction = shape[2] === undefined ? "" : shape[2];

    if (fraction.length > DECIMALS) {

        const excess = fraction.slice(DECIMALS);

        // Trailing zeros carry no value and are dropped. Anything
        // else is real precision this ledger cannot hold.
        if (/[^0]/.test(excess)) {
            return {
                valid: false,
                reason: AMOUNT_ERROR.PRECISION_EXCEEDED
            };
        }

        fraction = fraction.slice(0, DECIMALS);

    }

    // Pad, never round. String concatenation, so no arithmetic
    // touches the value before it is an integer.
    const padded = fraction.padEnd(DECIMALS, "0");

    const units = BigInt(whole + padded);

    // Bounded BEFORE Number(), in the same order
    // DepositProviderContract.readAmountUnits() does it: converting
    // first and checking afterwards checks a value that has
    // already lost its identity.
    if (units > BigInt(Number.MAX_SAFE_INTEGER)) {
        return { valid: false, reason: AMOUNT_ERROR.UNSAFE };
    }

    return { valid: true, units: Number(units) };

}


/**
 * Is this unit figure at or above the platform minimum?
 *
 * ---- WHY THE MINIMUM IS HERE AND NOT IN checkAmountUnits ----
 *
 * CP380 established the rule directly: business limits do not go
 * inside readAmountUnits or checkAmountUnits. Those answer "is
 * this a well-formed quantity of money" - a question with one
 * answer for all time. "Is ten USDT enough" is a commercial
 * decision that will change, and mixing the two would mean a
 * pricing change editing a money parser.
 *
 * So this is a separate, additive check at the provider policy
 * boundary, and the contract's shared rule is left alone.
 */
export function checkDepositMinimum(units) {

    if (!Number.isSafeInteger(units) || units <= 0) {
        return { valid: false, reason: AMOUNT_ERROR.NOT_A_DECIMAL };
    }

    if (units < DEPOSIT_MINIMUM_UNITS) {

        return {
            valid: false,
            reason: AMOUNT_ERROR.BELOW_MINIMUM,
            minimumUnits: DEPOSIT_MINIMUM_UNITS
        };

    }

    return { valid: true, units };

}


export default decimalTokensToUnits;
