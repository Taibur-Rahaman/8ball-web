// ============================================================
// PAYOUT NETWORK REGISTRY (CP397)
// ============================================================
//
// "May this network send a payout?" - and nothing else.
//
// The mirror of DepositNetworkRegistry, and separate from it for
// the reason CP397 gives: there is no longer a generic
// "supported network" question, because the answer differs by
// direction and a single answer to two questions is how the
// readWorld bug happened.
//
// ---- WHAT THIS FILE MUST NEVER IMPORT ----
//
// The NOWPayments adapter, the deposit webhook route, the deposit
// ingestion service, or the deposit credit processor. Asserted by
// the boundary tests.
//
// ---- IT IMPLEMENTS AND ACTIVATES NOTHING ----
//
// SUPPORTED_PAYOUT_NETWORKS is Object.freeze([]), there is no
// payout provider in this deployment
// (WITHDRAWAL_SEND_IMPLEMENTED is false and resolveProvider()
// returns the refusing NullPayoutProvider), and this file adds no
// capability of any kind. It answers a question about an empty
// list.
//
// ---- WHY IT READS THE ALLOWLIST FROM PayoutProviderContract ----
//
// Because that is where it already lived, and CP397 forbids a
// second source of truth. This registry asks the payout contract;
// it does not keep its own copy. That also means this file - and
// NOT the canonical definitions, and NOT the deposit registry -
// is the one that carries the payout contract dependency.

import {
    SUPPORTED_PAYOUT_NETWORKS
} from "../payments/PayoutProviderContract.js";

import {
    KNOWN_NETWORKS,
    canonicalNetwork
} from "./CanonicalNetworkDefinitions.js";


/** The direction this registry speaks for. Stated, not inferred. */
export const DIRECTION = "PAYOUT";


/**
 * The payout allowlist, re-exported for readers that need the
 * list rather than one answer.
 *
 * NOT a second source of truth: PayoutProviderContract owns it
 * and this is the same frozen array.
 */
export { SUPPORTED_PAYOUT_NETWORKS };


/**
 * May this network send a payout?
 *
 * `allowlist` is a parameter for the same testability reason the
 * deposit registry gives, and defaults to the real, empty list.
 * The DIRECTION is not a parameter.
 */
export function isPayoutNetworkSupported(
    value,
    allowlist = SUPPORTED_PAYOUT_NETWORKS
) {

    const canonical = canonicalNetwork(value);

    if (canonical === null) {
        return false;
    }

    if (!Array.isArray(allowlist)) {
        return false;
    }

    return allowlist.includes(canonical);

}


/**
 * How many KNOWN networks may currently send a payout.
 *
 * Reported by the activation posture as
 * `payoutSupportedNetworks`.
 */
export function payoutSupportedNetworkCount(
    allowlist = SUPPORTED_PAYOUT_NETWORKS
) {

    return KNOWN_NETWORKS
        .filter((network) =>
            isPayoutNetworkSupported(network, allowlist))
        .length;

}


export default isPayoutNetworkSupported;
