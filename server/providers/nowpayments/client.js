// ============================================================
// NOWPAYMENTS API CLIENT (CP390)
// ============================================================
//
// The outbound half: asking NOWPayments to create a payment so a
// player has an address to send USDT to.
//
// ---- THIS CLIENT CANNOT CREDIT ANYTHING ----
//
// It imports no wallet, ledger, escrow or database module. A
// response from it is a request for money, never a receipt of
// money: crediting happens only through an IPN, the adapter, and
// DepositProviderContract. So even a wholly wrong endpoint name
// here cannot produce a false balance - it produces a failed
// deposit request, loudly.
//
// ---- THE ENDPOINT IS UNVERIFIED ----
//
// POST /v1/payment with the key in `x-api-key` is CLAIMED, not
// confirmed: api.nowpayments.io is unreachable from the build
// environment (CP387, EAI_AGAIN) and every API detail in that
// brief was user-supplied. Listed in config.js's
// UNVERIFIED_PROVIDER_FACTS.
//
// ---- IT IS INERT UNTIL A NETWORK IS ACTIVATED ----
//
// createPayment() refuses before it opens a socket unless the
// requested network is in SUPPORTED_DEPOSIT_NETWORKS, which is
// Object.freeze([]). So today it always refuses with
// NETWORK_UNSUPPORTED and makes no outbound request at all. CP390
// requires that allowlist stay empty and nothing here changes it.
//
// ---- NO CREDENTIAL IS EVER LOGGED OR RETURNED ----
//
// The key goes into one header and nowhere else. It is not
// logged, not interpolated into a message, not echoed in a
// result, and not included in any error. Failures carry a stable
// code; the code is what goes in the log line, which is the same
// discipline payments.routes.js adopted when it replaced its
// signature log with a response code.

import {
    API_BASE_URL,
    apiBaseUrl,
    isSandbox,
    API_KEY_HEADER,
    CREATE_PAYMENT_PATH,
    NOWPAYMENTS_ERROR,
    PROVIDER_ID,
    apiKey
} from "./config.js";
import {
    DEPOSIT_MINIMUM_UNITS,
    checkDepositMinimum
} from "./amount.js";
import {
    payCurrencyForNetwork
} from "./networks.js";
import {
    SUPPORTED_DEPOSIT_ASSET,
    SUPPORTED_DEPOSIT_NETWORKS,
    isSupportedNetwork
} from "../../config/deposits.js";
import {
    UNITS_PER_USDT
} from "../../config/stakes.js";


/**
 * How long to wait before giving up on a create-payment call.
 *
 * Ten seconds. Long enough for a slow provider, short enough that
 * a player is not left staring at a spinner, and well inside the
 * 30-minute INTENT_TTL_MS that DepositIntentService applies to
 * the intent this call belongs to.
 */

/**
 * Where NOWPayments should send IPN callbacks for payments this
 * server opens. Absent, the dashboard default (if any) applies.
 * Must be the PUBLIC https origin of this API, e.g.
 * https://play.example.com; the route is appended here so the
 * env value never has to know it.
 */
export function ipnCallbackUrl(env = process.env) {
    // Step504: explicit full-URL override first, then the
    // public origin, then - sandbox ONLY - the staging origin.
    // Without any of these the create call carried no
    // ipn_callback_url and, with no dashboard default set,
    // IPNs never arrived and deposits never credited.
    const explicit = env.NOWPAYMENTS_IPN_CALLBACK_URL;
    if (typeof explicit === "string" &&
        explicit.trim().startsWith("https://")) {
        return explicit.trim();
    }
    const origin = env.PUBLIC_API_ORIGIN;
    if (typeof origin === "string" && origin.trim() !== "") {
        return origin.trim().replace(/\/+$/, "") +
            "/api/payments/webhook";
    }
    if (isSandbox(env)) {
        return "https://staging.8ballx.site/api/payments/webhook";
    }
    return null;
}

export const REQUEST_TIMEOUT_MS = 10_000;


/**
 * Outcomes. Three, and the third is the important one.
 */
export const CREATE_OUTCOME = Object.freeze({
    CREATED: "CREATED",
    REFUSED: "REFUSED",

    // ---- WHY INDETERMINATE EXISTS ----
    //
    // A timeout is NOT a failure. The request may have been
    // received, a payment may have been created, and an address
    // may now exist that this platform has never seen. Reporting
    // that as REFUSED would be a false statement about the
    // provider's state.
    INDETERMINATE: "INDETERMINATE"
});


/**
 * ---- A TIMED-OUT CREATE IS NEVER RETRIED ----
 *
 * Stated as a constant so it is a decision rather than an
 * omission, and so a test can assert it.
 *
 * CP183 recorded the exact reason as a TECHNICAL GAP against this
 * provider: "`unique_external_id` not documented as an
 * idempotency key; no lookup by our id; create->verify two-step
 * compounds a timeout." CP388 §9 then required that it not be
 * assumed away: "Do not assume order_id alone is a provider
 * idempotency key... If the provider does not support safe lookup
 * by our order_id, the local deposit intent must remain
 * unresolved/reviewable rather than creating an unbounded
 * duplicate-payment loop."
 *
 * So the arithmetic is: with no documented idempotency key and no
 * lookup by our own identifier, a retry cannot be proven to be
 * the same request. Retrying could create a SECOND payment
 * address for one intent. The player then has two addresses, one
 * of which this platform is not watching, and funds sent there
 * are stranded.
 *
 * One stalled deposit an operator can see is strictly better than
 * a second address nobody knows about. So: no retry, no
 * backoff, no "just once more". The intent stays unresolved and
 * reviewable, and a human resolves it.
 */
export const RETRY_ON_TIMEOUT = false;


/** The maximum attempts this client will ever make. */
export const MAX_ATTEMPTS = 1;


/**
 * Ask NOWPayments for a payment address.
 *
 * @param {object} request
 * @param {string} request.network canonical, e.g. "USDT_TRON"
 * @param {number} request.amountUnits integer minor units
 * @param {string} request.orderId our own deposit intent reference
 * @param {object} [options]
 * @param {Function} [options.fetchImpl] injected for tests
 * @param {object} [options.env]
 * @param {string[]} [options.networks] the allowlist to check
 * @returns {Promise<object>} { outcome, ... } never a credential
 *
 * ---- WHY THE ALLOWLIST IS AN OPTION ----
 *
 * It DEFAULTS to SUPPORTED_DEPOSIT_NETWORKS, so production
 * behaviour is decided by the shared allowlist and nothing here
 * can widen it. The parameter exists because that list is
 * Object.freeze([]), which means every path past the activation
 * gate - the timeout branch above all - would be unreachable and
 * therefore untested.
 *
 * This is the same seam DepositProviderContract already provides
 * for the same reason: validateObservation takes
 * `{ networks = SUPPORTED_DEPOSIT_NETWORKS }`. Following the
 * existing convention rather than inventing a second one.
 *
 * ---- WHY THE ORDER OF CHECKS ----
 *
 * Credentials, then network, then amount - cheapest and most
 * absolute first, and every one of them before any socket is
 * opened. A deployment with no key should not be able to generate
 * outbound traffic, and an unsupported network should not either.
 */
export async function createPayment(request, options = {}) {

    const env = options.env ?? process.env;
    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    const networks = options.networks ?? SUPPORTED_DEPOSIT_NETWORKS;

    const key = apiKey(env);

    if (key === null) {
        return Object.freeze({
            outcome: CREATE_OUTCOME.REFUSED,
            reason: NOWPAYMENTS_ERROR.API_KEY_MISSING
        });
    }

    if (!request || typeof request !== "object") {
        return Object.freeze({
            outcome: CREATE_OUTCOME.REFUSED,
            reason: NOWPAYMENTS_ERROR.MALFORMED_RESPONSE
        });
    }

    // ---- THE ACTIVATION GATE ----
    //
    // Checked against the shared allowlist, not against this
    // module's own idea of what exists. With
    // SUPPORTED_DEPOSIT_NETWORKS empty this refuses everything,
    // which is the correct posture while no network has been
    // chosen.
    if (!isSupportedNetwork(request.network, networks)) {

        return Object.freeze({
            outcome: CREATE_OUTCOME.REFUSED,
            reason: "NETWORK_UNSUPPORTED",
            supportedNetworks: networks.length
        });

    }

    const payCurrency = payCurrencyForNetwork(request.network);

    if (payCurrency === null) {
        return Object.freeze({
            outcome: CREATE_OUTCOME.REFUSED,
            reason: "NETWORK_UNRESOLVED"
        });
    }

    const floor = checkDepositMinimum(request.amountUnits);

    if (!floor.valid) {
        return Object.freeze({
            outcome: CREATE_OUTCOME.REFUSED,
            reason: floor.reason,
            minimumUnits: DEPOSIT_MINIMUM_UNITS
        });
    }

    const orderId = typeof request.orderId === "string"
        ? request.orderId.trim()
        : "";

    if (orderId === "") {
        return Object.freeze({
            outcome: CREATE_OUTCOME.REFUSED,
            reason: "MISSING_ORDER_ID"
        });
    }

    // ---- UNITS BACK OUT TO A DECIMAL, BY TEXT ----
    //
    // The provider wants a token quantity, not minor units. The
    // conversion is done on the DIGITS - integer division and
    // remainder on a BigInt, then string assembly - so no float
    // touches a money figure on the way out either. No toFixed,
    // which would round, and no division into a Number, which
    // would be a float.
    const units = BigInt(floor.units);
    const scale = BigInt(UNITS_PER_USDT);
    const whole = units / scale;
    const fraction = (units % scale)
        .toString()
        .padStart(String(UNITS_PER_USDT).length - 1, "0")
        .replace(/0+$/, "");

    const priceAmount = fraction === ""
        ? whole.toString()
        : `${whole.toString()}.${fraction}`;

    const controller = new AbortController();

    const timer = setTimeout(
        () => controller.abort(), REQUEST_TIMEOUT_MS);

    try {

        const response = await fetchImpl(
            `${apiBaseUrl(env)}${CREATE_PAYMENT_PATH}`,
            {
                method: "POST",
                signal: controller.signal,
                headers: {
                    "content-type": "application/json",

                    // The only place the key appears.
                    [API_KEY_HEADER]: key
                },
                body: JSON.stringify({
                    // Step504: provider docs price in lowercase
                    // codes ("usd") and numeric amounts; pinning
                    // pay_amount to the same USDT figure keeps
                    // actually_paid == intent amount on an exact
                    // payment, which the exact-amount credit
                    // boundary requires.
                    price_amount: Number(priceAmount),
                    price_currency:
                        SUPPORTED_DEPOSIT_ASSET.toLowerCase(),
                    pay_amount: Number(priceAmount),
                    pay_currency: payCurrency,
                    order_id: orderId,
                    order_description: "8 Ball Pool Arena deposit",
                    ...(ipnCallbackUrl(env) === null
                        ? {}
                        : { ipn_callback_url: ipnCallbackUrl(env) })
                })
            }
        );

        if (!response || typeof response.status !== "number") {
            return Object.freeze({
                outcome: CREATE_OUTCOME.REFUSED,
                reason: NOWPAYMENTS_ERROR.MALFORMED_RESPONSE
            });
        }

        if (response.status < 200 || response.status >= 300) {

            // The provider's body is NOT returned to the caller.
            // It is the provider's text, it may name internal
            // detail, and a stable code is what a log and a
            // response should share.
            return Object.freeze({
                outcome: CREATE_OUTCOME.REFUSED,
                reason: NOWPAYMENTS_ERROR.TRANSPORT_FAILED,
                httpStatus: response.status
            });

        }

        let body;

        try {

            body = await response.json();

        } catch {

            return Object.freeze({
                outcome: CREATE_OUTCOME.REFUSED,
                reason: NOWPAYMENTS_ERROR.MALFORMED_RESPONSE
            });

        }

        const paymentId = body && body.payment_id !== undefined
            ? String(body.payment_id).trim()
            : "";

        const payAddress = body && typeof body.pay_address === "string"
            ? body.pay_address.trim()
            : "";
        const payAmount = body && body.pay_amount !== undefined
            && body.pay_amount !== null
            ? String(body.pay_amount).trim()
            : "";

        if (paymentId === "" || payAddress === "") {

            // A create that cannot be identified afterwards is as
            // bad as a timeout, and for the same reason: there may
            // now be an address nobody is watching.
            return Object.freeze({
                outcome: CREATE_OUTCOME.INDETERMINATE,
                reason: NOWPAYMENTS_ERROR.MALFORMED_RESPONSE,
                retryable: RETRY_ON_TIMEOUT
            });

        }

        return Object.freeze({
            outcome: CREATE_OUTCOME.CREATED,
            provider: PROVIDER_ID,
            paymentId,
            payAddress,
            payAmount,
            payCurrency,
            network: request.network,
            amountUnits: floor.units
        });

    } catch (error) {

        // ---- ABORT IS THE TIMEOUT ----
        //
        // Reported as INDETERMINATE and explicitly NOT retryable.
        // See RETRY_ON_TIMEOUT above for why a second attempt is
        // the dangerous option rather than the safe one.
        const aborted = error && (
            error.name === "AbortError" ||
            controller.signal.aborted);

        if (aborted) {

            return Object.freeze({
                outcome: CREATE_OUTCOME.INDETERMINATE,
                reason: NOWPAYMENTS_ERROR.TIMEOUT_INDETERMINATE,
                retryable: RETRY_ON_TIMEOUT,

                // Said out loud in the result, because the caller
                // is the deposit intent path and this is what it
                // must do about it.
                action: "LEAVE_INTENT_UNRESOLVED_FOR_REVIEW"
            });

        }

        // A transport failure before any bytes were sent is
        // arguably safe to retry, but this client cannot tell
        // "connection refused" from "response lost on the way
        // back" with any confidence, and the second is the
        // expensive one. So it does not guess either.
        return Object.freeze({
            outcome: CREATE_OUTCOME.INDETERMINATE,
            reason: NOWPAYMENTS_ERROR.TRANSPORT_FAILED,
            retryable: RETRY_ON_TIMEOUT,
            action: "LEAVE_INTENT_UNRESOLVED_FOR_REVIEW"
        });

    } finally {

        clearTimeout(timer);

    }

}


export default createPayment;
