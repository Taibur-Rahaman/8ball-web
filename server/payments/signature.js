import crypto from "crypto";

// ============================================================
// WEBHOOK SIGNATURE VERIFICATION - PROVIDER NEUTRAL
// ============================================================
//
// Decides one question: were these exact bytes signed by someone
// holding the shared secret?
//
// That is the whole responsibility. It does not know what a
// payment is, never touches a wallet, opens no database
// connection and imports nothing from this repository. A helper
// that decides authenticity must be verifiable on its own, and
// anything it could reach into is something a test would have to
// stand up before it could ask the only question that matters.
//
// ---- WHY NO PROVIDER IS NAMED HERE ----
// Every rail computes an HMAC over the request body and sends the
// digest in a header, but they disagree on everything around it:
// the header name, whether the digest is hex or base64, whether
// it carries a "sha256=" prefix, whether a timestamp is prepended
// to the signed payload, and how many candidate signatures may
// arrive at once during a secret rotation.
//
// Guessing any of that now would bake one provider's dialect into
// the core check and make it wrong for the next one. So this
// function takes the raw bytes, one signature and one secret, and
// the ADAPTER that knows a specific provider's dialect - whenever
// there is one - is what pulls the signature out of a header and
// hands it here already normalised.
//
// ---- THE SECRET ----
// Deliberately a PARAMETER, not an environment read. Naming an
// environment variable would mean naming a provider, and the
// repository has no provider yet. When one exists, the binding
// follows the existing fail-fast convention in config/auth.js:9-30
// - a required() that throws at import time rather than letting
// the server boot with a missing key.
//
// The secret is never logged, never returned, never included in
// an error message and never compared with a non-constant-time
// operation. There is no console call anywhere in this file.

/**
 * Digest used when the caller does not choose one.
 *
 * SHA-256 because every mainstream rail supports it and its
 * digest is a fixed 64 hex characters, which keeps the
 * length check below a constant rather than something an
 * attacker can influence.
 */
export const DEFAULT_ALGORITHM = "sha256";


/**
 * Compare two strings without leaking their contents through
 * timing.
 *
 * ---- WHY COMPARE THE HEX TEXT AND NOT THE DECODED BYTES ----
 * The obvious implementation decodes both sides with
 * Buffer.from(value, "hex") and compares the digests. It is
 * wrong in a way that is easy to miss: Buffer.from() SILENTLY
 * TRUNCATES at the first character that is not valid hex. A
 * signature of "zz" decodes to a zero-length buffer, and a
 * zero-length buffer compared against a zero-length slice can be
 * made to match. Comparing the encoded text instead means a
 * malformed signature is simply text that differs.
 *
 * ---- WHY LENGTH IS CHECKED FIRST ----
 * crypto.timingSafeEqual THROWS on unequal lengths rather than
 * returning false, so the guard is required for the function to
 * work at all. It leaks only the length of the expected digest,
 * which is a published constant of the algorithm and not a
 * secret.
 *
 * @param {string} expected
 * @param {string} provided
 * @returns {boolean}
 */
function constantTimeStringEqual(expected, provided) {

    const a = Buffer.from(expected, "utf8");
    const b = Buffer.from(provided, "utf8");

    if (a.length !== b.length) {
        return false;
    }

    return crypto.timingSafeEqual(a, b);

}


/**
 * Was this exact byte sequence signed with this secret?
 *
 * ---- MISSING SECRET THROWS; BAD SIGNATURE RETURNS FALSE ----
 * These are different failures and must not look the same. A
 * missing secret is a DEPLOYMENT fault: the server is
 * misconfigured and cannot decide the question at all. Returning
 * false there would quietly turn every request into "not
 * authentic", which looks identical to an attack in the logs and
 * would hide a broken deployment for as long as no legitimate
 * event arrived. It throws, matching config/auth.js.
 *
 * A bad or absent signature is a normal, expected REQUEST
 * outcome - the answer is no, and no is a value, not an error.
 *
 * @param {Buffer} rawBytes   exact bytes as received
 * @param {string} signature  digest to check, hex
 * @param {string|Buffer} secret shared signing secret
 * @param {object} [options]
 * @param {string} [options.algorithm] OpenSSL digest name
 * @returns {boolean}
 * @throws {TypeError} rawBytes is not a Buffer
 * @throws {Error} the secret is missing or empty
 */
export function verifySignature(
    rawBytes,
    signature,
    secret,
    { algorithm = DEFAULT_ALGORITHM } = {}
) {

    // ---- the bytes ----
    //
    // A Buffer is required rather than accepted-if-convenient. A
    // string would have to be encoded back to bytes to be hashed,
    // and any encoding choice made here could differ from the one
    // that produced the request - which is exactly the class of
    // bug this whole phase exists to prevent. The caller must
    // hand over what arrived on the wire.
    if (!Buffer.isBuffer(rawBytes)) {

        throw new TypeError(
            "Raw body must be a Buffer of the exact bytes " +
            "received. Re-serialising a parsed body cannot " +
            "reproduce them."
        );

    }

    // ---- the secret ----
    //
    // The message names the fault and never the value.
    const secretIsUsable =
        (typeof secret === "string" && secret.length > 0) ||
        (Buffer.isBuffer(secret) && secret.length > 0);

    if (!secretIsUsable) {

        throw new Error(
            "Missing webhook signing secret. Signature " +
            "verification cannot proceed without one."
        );

    }

    // ---- the signature ----
    //
    // Absent, empty or not a string is a refusal, not a throw.
    if (typeof signature !== "string" || signature.length === 0) {
        return false;
    }

    let expected;

    try {

        expected = crypto
            .createHmac(algorithm, secret)
            .update(rawBytes)
            .digest("hex");

    } catch (error) {

        // An unknown digest name is a configuration fault, and is
        // re-raised as one. The original error is not attached:
        // it carries no secret today, but it originates in
        // OpenSSL and its text is not this file's to guarantee.
        throw new Error(
            `Unsupported signature algorithm: ${String(algorithm)}`
        );

    }

    // Hex has one canonical form here, but rails differ on case
    // and neither is wrong. Normalising both sides is not a
    // provider assumption - it is the definition of hex.
    return constantTimeStringEqual(
        expected,
        signature.trim().toLowerCase()
    );

}


export default verifySignature;
