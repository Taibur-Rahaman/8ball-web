// ============================================================
// FAKE DEPOSIT PROVIDER + TEST OPEN-DEPOSIT - 13 Dec 2026
// ============================================================
//
// The stand-in for NOWPayments on the HTTP intent path, for the
// three suites that create intents over real HTTP
// (PaymentIntentTest, PaymentConcurrencyTest,
// PaymentEventFlowTest). Before this file those suites crashed
// with 400 NETWORK_UNSUPPORTED: the route calls the real
// openDeposit, which refuses when no network is configured, and
// the real provider client then refuses without an API key -
// neither of which exists, or may exist, in a test process.
//
// ---- WHY A STAND-IN, AND WHAT IT STANDS IN FOR ----
//
// Only the PROVIDER half: the transport to NOWPayments and the
// address it returns. Everything else on the path stays real -
// authentication, the compliance boundary, the posture gate,
// createIntent (reference, hash, caps, rate limit), the rail's
// network check, the intent row and its provider columns. The
// fake is handed to the REAL openDeposit through its existing
// options.createPayment seam, exactly as forTests hands the REAL
// creditPaymentEvent a test allowlist (see
// ./support/depositObservation.js). Nothing about the contract,
// the credit boundary or the ledger is stubbed, replaced or
// bypassed.
//
// ---- THE NETWORK IS THE TEST ONE, NEVER A REAL CHAIN ----
//
// The wrapper defaults the network to TESTNET, the same
// not-a-chain the webhook observations in these suites already
// carry, so the intent and the observation agree at
// matchesIntent. It never names a real chain: a test that
// depended on the production allowlist would break the day the
// rail is re-closed, and the guard suites pin that allowlist
// closed. The wrapper's default is overridden by an explicit
// network in the body, so a suite can still drive a refusal.
//
// ---- WHAT THIS DOES NOT DO ----
//
// It opens no socket, holds no credential and invents no money:
// the address and payment id are fixed strings derived from the
// intent reference, the amount is the requested amount rendered
// as decimal text, and no balance, ledger or escrow is touched
// (openDeposit never touches those either). The platform deposit
// minimum IS enforced, through the real checkDepositMinimum -
// the suites' fixture amounts sit at or above 10 USDT for
// exactly this reason, and the minimum rule itself is pinned by
// NowPaymentsAdapterTest against the real client. It cannot leak
// into production: nothing under server/ imports it, and
// DepositObservationWiringTest W4 asserts TESTNET appears in no
// production file.
//
// Not a *Test.js file, so the runner does not execute it.

import { openDeposit } from "../../payments/DepositRailService.js";
import {
    checkDepositMinimum
} from "../../providers/nowpayments/amount.js";
import { UNITS_PER_USDT } from "../../config/stakes.js";
import {
    TEST_NETWORK,
    TEST_NETWORKS
} from "./depositObservation.js";


/** The shape openDeposit reads. Mirrors CREATE_OUTCOME. */
const OUTCOME = Object.freeze({
    CREATED: "CREATED",
    REFUSED: "REFUSED"
});


/**
 * A stand-in for createPayment() that never leaves the process.
 *
 * Gates on the injected allowlist exactly as the real client
 * does, then answers CREATED with a plainly fake address. The
 * fake values are derived from the order id (the intent
 * reference) so two intents never share a payment id or an
 * address, and so a stored row can be traced back to its intent
 * without anything real being implied.
 *
 * @param {object} request { network, amountUnits, orderId }
 * @param {object} [options]
 * @param {string[]} [options.networks] allowlist; TEST_NETWORKS
 */
export async function fakeCreatePayment(request, options = {}) {

    const networks = options.networks ?? TEST_NETWORKS;

    const network = typeof request?.network === "string"
        ? request.network.trim().toUpperCase()
        : "";

    if (!networks.includes(network)) {
        return Object.freeze({
            outcome: OUTCOME.REFUSED,
            reason: "NETWORK_UNSUPPORTED"
        });
    }

    const orderId = typeof request?.orderId === "string"
        ? request.orderId.trim()
        : "";

    if (orderId === "") {
        return Object.freeze({
            outcome: OUTCOME.REFUSED,
            reason: "MISSING_ORDER_ID"
        });
    }

    const floor = checkDepositMinimum(request.amountUnits);

    if (!floor.valid) {
        return Object.freeze({
            outcome: OUTCOME.REFUSED,
            reason: floor.reason
        });
    }

    // ---- UNITS BACK OUT TO A DECIMAL, BY TEXT ----
    //
    // The same digits-as-BigInt rendering the real client does,
    // so the stored pay amount is the requested amount and no
    // float touches a money figure here either.
    const units = BigInt(floor.units);
    const scale = BigInt(UNITS_PER_USDT);
    const whole = units / scale;
    const fraction = (units % scale)
        .toString()
        .padStart(String(UNITS_PER_USDT).length - 1, "0")
        .replace(/0+$/, "");

    const payAmount = fraction === ""
        ? whole.toString()
        : `${whole.toString()}.${fraction}`;

    const tag = orderId.slice(0, 16);

    return Object.freeze({
        outcome: OUTCOME.CREATED,
        provider: "NOWPAYMENTS",
        paymentId: `test-provider-${tag}`,
        payAddress: `TESTNET-FAKE-ADDRESS-${tag}`,
        payAmount,
        payCurrency: TEST_NETWORK,
        network,
        amountUnits: floor.units
    });

}


/**
 * The REAL openDeposit with the test network and the fake
 * provider injected - nothing else changed.
 *
 * @param {object} [overrides]
 * @param {string[]} [overrides.networks] default TEST_NETWORKS
 * @param {Function} [overrides.createPayment] default
 *   fakeCreatePayment
 * @returns {(userId: string, body: object) => Promise<object>}
 *   a function with openDeposit's own (userId, request) shape,
 *   for passing to createPaymentIntentsRouter({ openDeposit })
 */
export function createTestOpenDeposit(overrides = {}) {

    const networks = overrides.networks ?? TEST_NETWORKS;
    const createPayment = overrides.createPayment ?? fakeCreatePayment;

    return (userId, body) => openDeposit(userId, {

        // The test network, unless the body names one - so the
        // suites' existing bodies (amount/currency only) reach
        // the provider, and a suite can still drive a refusal
        // by naming an unsupported network explicitly.
        network: TEST_NETWORK,
        ...body

    }, { networks, createPayment });

}


export default fakeCreatePayment;
