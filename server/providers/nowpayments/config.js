// ============================================================
// NOWPAYMENTS CONFIGURATION (CP390)
// ============================================================
//
// Credential presence, the provider identifier, the IPN header
// name, and the platform deposit minimum.
//
// ---- WHAT THIS FILE DECIDES, AND WHAT IT DOES NOT ----
//
// It decides whether this rail is CONFIGURED. It does NOT decide
// whether any network is SUPPORTED - that stays in
// config/deposits.js, whose SUPPORTED_DEPOSIT_NETWORKS is an
// empty frozen array and is deliberately not touched here.
// Configuring a credential must never activate a chain.
//
// server/config/deposits.js says of itself: "this file decides
// whether a rail is CONFIGURED, never how to talk to it." This
// file is the other half - how to talk to NOWPayments - and it
// lives under server/providers/ because WebhookSignatureTest L5
// asserts server/payments holds only provider-neutral pieces.
//
// ---- CREDENTIALS ARE READ, NEVER RETURNED TOGETHER ----
//
// Each accessor returns one value or null. There is no
// describe() that returns secrets, and the posture function
// reports PRESENCE ONLY - a boolean per credential, never a
// value, never a prefix, never a length. Evidence files and logs
// get the boolean.

/**
 * ---- UNVERIFIED PROVIDER FACTS ----
 *
 * Collected in one place so a future checkpoint can confirm or
 * correct them without searching, and so no reader mistakes them
 * for established facts.
 *
 * CP387 established that api.nowpayments.io is not reachable from
 * the build environment (EAI_AGAIN), and that every API detail in
 * that brief was user-supplied. CP184 rates NOWPayments `I`
 * (INSUFFICIENT_EVIDENCE) on its asset table because the
 * published tables are JavaScript-rendered and cannot be read
 * from static documentation.
 *
 * So the following are RECORDED AS CLAIMED, not verified:
 *
 *   1. The IPN header is `x-nowpayments-sig`.
 *   2. The create-payment endpoint is POST /v1/payment, and the
 *      API key travels in `x-api-key`.
 *   3. The nine payment_status values enumerated in status.js.
 *   4. The USDT currency codes enumerated in networks.js.
 *   5. `actually_paid` is a DECIMAL TOKEN QUANTITY (10.5 meaning
 *      ten and a half USDT), not an integer minor-unit figure.
 *      See amount.js, where that reading is named and tested
 *      rather than assumed silently - this is the exact class of
 *      error CP374 identified as invisible to every test in this
 *      repository.
 *
 * None of these can mis-credit a wallet on their own: the credit
 * boundary is DepositProviderContract.validateObservation(), the
 * network allowlist is empty, and a wrong endpoint name fails
 * loudly rather than quietly.
 */
export const UNVERIFIED_PROVIDER_FACTS = Object.freeze([
    "IPN_HEADER_NAME",
    "CREATE_PAYMENT_ENDPOINT",
    "API_KEY_HEADER_NAME",
    "PAYMENT_STATUS_VALUES",
    "USDT_CURRENCY_CODES",
    "ACTUALLY_PAID_IS_DECIMAL_TOKENS"
]);


/**
 * The provider identifier, as it is written to payment_events.
 *
 * Upper case and 11 characters, inside the VARCHAR(30) bound
 * PaymentEventIngestion enforces as PROVIDER_MAX.
 * validateEnvelope() upper-cases what it receives, so this
 * constant is already in the stored form and the two cannot
 * disagree.
 */
export const PROVIDER_ID = "NOWPAYMENTS";


/**
 * The IPN signature header.
 *
 * Deliberately NOT config/payments.js's SIGNATURE_HEADER
 * ("x-payment-signature"). That header belongs to the
 * provider-neutral raw-byte rail, and the two schemes are not
 * interchangeable: this one is HMAC-SHA512 over key-sorted JSON,
 * that one is HMAC-SHA256 over the exact wire bytes. Two schemes
 * sharing one header name is how a deployment ends up verifying
 * the wrong thing.
 */
export const IPN_SIGNATURE_HEADER = "x-nowpayments-sig";


/** Claimed create-payment endpoint. See UNVERIFIED_PROVIDER_FACTS. */
export const API_BASE_URL = "https://api.nowpayments.io";
export const SANDBOX_API_BASE_URL = "https://api-sandbox.nowpayments.io";

/**
 * Which NOWPayments API this deployment talks to.
 *
 *   NOWPAYMENTS_ENV=sandbox  -> api-sandbox.nowpayments.io (fake USDT,
 *                               keys from account-sandbox.nowpayments.io)
 *   anything else / unset    -> api.nowpayments.io (real money)
 *
 * Read per call so a test can flip it without reloading modules.
 */
export function apiBaseUrl(env = process.env) {
    const value = typeof env.NOWPAYMENTS_ENV === "string"
        ? env.NOWPAYMENTS_ENV.trim().toLowerCase()
        : "";
    return value === "sandbox" ? SANDBOX_API_BASE_URL : API_BASE_URL;
}

export function isSandbox(env = process.env) {
    return apiBaseUrl(env) === SANDBOX_API_BASE_URL;
}
export const CREATE_PAYMENT_PATH = "/v1/payment";
export const API_KEY_HEADER = "x-api-key";


/**
 * Refusal codes. Stable strings, safe to log and safe on the wire.
 */
export const NOWPAYMENTS_ERROR = Object.freeze({
    NOT_CONFIGURED: "NOWPAYMENTS_NOT_CONFIGURED",
    IPN_SECRET_MISSING: "NOWPAYMENTS_IPN_SECRET_MISSING",
    API_KEY_MISSING: "NOWPAYMENTS_API_KEY_MISSING",
    BELOW_MINIMUM: "DEPOSIT_BELOW_MINIMUM",
    TIMEOUT_INDETERMINATE: "NOWPAYMENTS_TIMEOUT_INDETERMINATE",
    TRANSPORT_FAILED: "NOWPAYMENTS_TRANSPORT_FAILED",
    MALFORMED_RESPONSE: "NOWPAYMENTS_MALFORMED_RESPONSE"
});


/**
 * One non-empty trimmed environment value, or null.
 *
 * Whitespace is treated as absent: a deployment template that
 * leaves `NOWPAYMENTS_IPN_SECRET=" "` behind has not configured a
 * secret, and letting that count would arm the rail with a value
 * no signature can match.
 */
function readSecretPresence(env, name) {

    const value = env[name];

    if (typeof value !== "string") {
        return null;
    }

    const trimmed = value.trim();

    return trimmed === "" ? null : trimmed;

}


/**
 * The IPN signing secret, or null.
 *
 * Read per call rather than snapshotted at module load, matching
 * config/payments.js's webhookSecret(): a deployment that adds
 * the secret should not need a code change, and tests must be
 * able to exercise both states without re-importing.
 */
export function ipnSecret(env = process.env) {
    return readSecretPresence(env, "NOWPAYMENTS_IPN_SECRET");
}


/** The API key, or null. Never logged, never returned in a posture. */
export function apiKey(env = process.env) {
    return readSecretPresence(env, "NOWPAYMENTS_API_KEY");
}


/**
 * PRESENCE ONLY. Booleans, never values.
 *
 * Safe to write into an evidence file, a log line or an HTTP
 * response. There is deliberately no field here that could carry
 * a secret, a prefix or a character count - a length is a hint,
 * and a hint about a signing key is still a leak.
 */
export function describeNowPaymentsPosture(env = process.env) {

    const hasIpnSecret = ipnSecret(env) !== null;
    const hasApiKey = apiKey(env) !== null;

    const missing = [];

    if (!hasIpnSecret) {
        missing.push(NOWPAYMENTS_ERROR.IPN_SECRET_MISSING);
    }

    if (!hasApiKey) {
        missing.push(NOWPAYMENTS_ERROR.API_KEY_MISSING);
    }

    return Object.freeze({
        provider: PROVIDER_ID,
        hasIpnSecret,
        hasApiKey,
        credentialsConfigured: hasIpnSecret && hasApiKey,
        missing: Object.freeze(missing),

        // Stated so no reader infers activation from credentials.
        // Both remain the responsibility of config/deposits.js and
        // NetworkRegistry, and neither is changed by this rail
        // existing.
        networkActivated: false,
        depositRailImplemented: false
    });

}


export default describeNowPaymentsPosture;
