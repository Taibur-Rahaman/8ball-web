import crypto from "node:crypto";

// ============================================================
// NOWPAYMENTS IPN SIGNATURE (CP389)
// ============================================================
//
// ---- WHY THIS IS NOT signature.js ----
//
// server/payments/signature.js answers one question: "were these
// exact bytes signed with this secret?" It requires a Buffer of the
// wire bytes and says why in its own comment - any re-serialisation
// could differ from what produced the request, "which is exactly
// the class of bug this whole phase exists to prevent".
//
// Its tests enforce that, deliberately:
//
//   WebhookSignatureTest B4  reordering equivalent JSON must FAIL
//   WebhookSignatureTest I5  a re-serialised body must FAIL
//
// NOWPayments signs the opposite thing. Its documented IPN scheme
// is: parse the JSON, sort the keys, re-serialise, HMAC-SHA512.
// Key-sorted re-serialisation is precisely what B4 and I5 assert
// must not verify.
//
// So this lives in its own module. signature.js keeps its raw-byte
// guarantee and all 93 of its assertions; NOWPayments gets its
// documented canonicalisation; and the two different security
// models stay visibly different instead of being merged into one
// function whose behaviour depends on who called it. A verifier
// that must reject re-serialisation for one rail and accept it for
// another is no longer a control.
//
// Nothing here is imported by signature.js and nothing here imports
// it. The isolation is the point.
//
// ---- WHY THIS IS NOT UNDER server/payments ----
//
// WebhookSignatureTest L5 asserts, by exact allowlist, that
// server/payments holds only its 32 PROVIDER-NEUTRAL pieces, and
// L5r adds that "NOT ONE of them names a rail or declares a
// dependency on one". It reads the directory with a non-recursive
// readdirSync, so a `providers/` subdirectory would appear as an
// entry and trip it too.
//
// That guard is the repository telling us where rails go: not in
// server/payments. A module named after a provider lives under
// server/providers/<rail>/ instead, and the neutral directory stays
// enumerable and neutral.
//
// ---- SORTING IS RECURSIVE ----
//
// The provider documents sorting the payload's keys. Sorting
// nested objects too is a superset: for a flat payload it is
// identical, and for a nested one it removes an ordering dependency
// rather than adding one. If a future payload turns out to be
// order-sensitive at depth, that is a provider fact to confirm -
// not something to discover from a failing signature in production.

/**
 * Recursively key-sorts a JSON-shaped value.
 *
 * Arrays keep their order - array order is data, not formatting.
 */
function sortObject(value) {

    if (Array.isArray(value)) {
        return value.map(sortObject);
    }

    if (value !== null && typeof value === "object") {

        return Object.keys(value)
            .sort()
            .reduce((result, key) => {
                result[key] = sortObject(value[key]);
                return result;
            }, {});

    }

    return value;

}


/**
 * The exact string NOWPayments signs.
 *
 * Exported so a test can assert the canonical form directly rather
 * than inferring it from a hash that happens to match.
 *
 * @param {object} payload parsed IPN body
 * @returns {string}
 */
export function canonicalizeNowPaymentsPayload(payload) {

    if (payload === null ||
        typeof payload !== "object" ||
        Array.isArray(payload)) {

        throw new TypeError(
            "NOWPayments IPN payload must be a JSON object"
        );

    }

    return JSON.stringify(sortObject(payload));

}


/**
 * HMAC-SHA512 over the canonical payload, lowercase hex.
 *
 * ---- A MISSING SECRET THROWS ----
 *
 * It does not return a signature that cannot match, and the
 * verifier below does not swallow it. signature.js:152 takes the
 * same position: "Missing webhook signing secret. Signature
 * verification cannot proceed without one."
 *
 * The reason is operational. A deployment with NOWPAYMENTS_IPN_SECRET
 * unset would otherwise reject every genuine IPN and look exactly
 * like an attack in the logs, while the real fault is one absent
 * environment variable. Configuration faults and authentication
 * failures must not share an outcome.
 *
 * @param {object} payload
 * @param {string} secret
 * @returns {string} lowercase hex
 */
export function createNowPaymentsIpnSignature(payload, secret) {

    if (typeof secret !== "string" || secret.length === 0) {

        throw new Error(
            "Missing NOWPayments IPN secret. Signature " +
            "verification cannot proceed without one."
        );

    }

    const canonical = canonicalizeNowPaymentsPayload(payload);

    return crypto
        .createHmac("sha512", secret)
        .update(canonical, "utf8")
        .digest("hex");

}


/**
 * Verifies an `x-nowpayments-sig` header against a parsed body.
 *
 * Returns false for anything the provider could have got wrong:
 * absent, non-string or malformed signature, or a payload that is
 * not a JSON object.
 *
 * THROWS for a missing secret - see above. That is ours, not theirs.
 *
 * @param {object} payload parsed IPN body
 * @param {string} signature value of x-nowpayments-sig
 * @param {string} secret NOWPAYMENTS_IPN_SECRET
 * @returns {boolean}
 */
export function verifyNowPaymentsIpn(payload, signature, secret) {

    // The secret check runs FIRST and is allowed to throw, before
    // any attacker-supplied value is examined. Ordering it after
    // the signature check would let a malformed header mask a
    // misconfigured deployment.
    if (typeof secret !== "string" || secret.length === 0) {

        throw new Error(
            "Missing NOWPayments IPN secret. Signature " +
            "verification cannot proceed without one."
        );

    }

    if (typeof signature !== "string" || signature.length === 0) {
        return false;
    }

    let expected;

    try {
        expected = createNowPaymentsIpnSignature(payload, secret);
    } catch {

        // Only a malformed payload can reach here now: the secret
        // was already proved usable above.
        return false;

    }

    // Compared as the hex TEXT rather than decoded bytes. A header
    // containing non-hex characters has no byte form, and
    // Buffer.from(x, "hex") would silently truncate it into
    // something that could collide. Comparing the text refuses it
    // on length instead.
    const supplied = Buffer.from(
        signature.trim().toLowerCase(), "utf8");

    const expectedBuffer = Buffer.from(expected, "utf8");

    // timingSafeEqual throws on unequal lengths, so the lengths are
    // compared first. A length mismatch is already a mismatch and
    // leaks nothing a caller does not know from its own input.
    if (supplied.length !== expectedBuffer.length) {
        return false;
    }

    return crypto.timingSafeEqual(supplied, expectedBuffer);

}


export default verifyNowPaymentsIpn;
