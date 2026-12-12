// ============================================================
// DEPOSIT NETWORK REGISTRY (CP397)
// ============================================================
//
// "May this network receive a deposit?" - and nothing else.
//
// ---- WHY A DIRECTIONAL REGISTRY AT ALL ----
//
// The predecessor was one bidirectional predicate:
//
//     isSupportedNetwork(value, { direction = "PAYOUT", allowlist })
//
// Two faults, both found by CP394/CP396 rather than theorised:
//
//   1. It imported BOTH allowlists, which dragged the payout
//      contract, the withdrawal state machine and the payout
//      provider into the inbound deposit route's import closure.
//
//   2. The direction DEFAULTED, and it defaulted to PAYOUT. Three
//      production call sites omitted it. One of them -
//      ProductionActivationService.readWorld - had `direction` in
//      scope, used it for the adjacent rail flag, and did not pass
//      it here: so a DEPOSIT question was answered against the
//      PAYOUT allowlist. Both lists are empty, so it was
//      unobservable; it would not have stayed unobservable.
//
// A directional registry cannot have that bug. There is no
// direction argument to omit, because the module IS the
// direction. Asking the wrong question requires importing the
// wrong file, which a reader can see and a test can assert.
//
// ---- WHAT THIS FILE MUST NEVER IMPORT ----
//
// SUPPORTED_PAYOUT_NETWORKS, PayoutProviderContract,
// payoutProvider, WithdrawalStateMachine, or any payout
// activation service. Asserted by the boundary tests.
//
// ---- IT ACTIVATES NOTHING ----
//
// SUPPORTED_DEPOSIT_NETWORKS is Object.freeze([]), so every
// function here answers "no" for every network today. That is the
// correct posture while no network has been chosen, and this file
// does not contain a value that could change it.

import {
    SUPPORTED_DEPOSIT_NETWORKS
} from "../config/deposits.js";

import {
    KNOWN_NETWORKS,
    canonicalNetwork
} from "./CanonicalNetworkDefinitions.js";


/** The direction this registry speaks for. Stated, not inferred. */
export const DIRECTION = "DEPOSIT";


/**
 * The deposit allowlist, re-exported for readers that need to see
 * it rather than ask about one network.
 *
 * NOT a second source of truth: config/deposits.js owns it and
 * this is the same frozen array, not a copy.
 */
export { SUPPORTED_DEPOSIT_NETWORKS };


/**
 * May this network receive a deposit?
 *
 * ---- WHY allowlist IS STILL A PARAMETER ----
 *
 * It defaults to the real, empty allowlist, so production
 * behaviour is decided by config/deposits.js and nothing here can
 * widen it. The parameter exists because the real list is
 * `Object.freeze([])`, which would otherwise make every
 * past-the-gate path unreachable and therefore untestable - the
 * same seam DepositProviderContract.validateObservation already
 * provides, for the same reason.
 *
 * What is NOT a parameter is the DIRECTION. That is the point of
 * the file.
 */
export function isDepositNetworkSupported(
    value,
    allowlist = SUPPORTED_DEPOSIT_NETWORKS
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
 * How many KNOWN networks may currently receive a deposit.
 *
 * This is what the activation posture reports as
 * `depositSupportedNetworks`. It used to be a single
 * direction-less `supportedNetworks`, which had no correct answer
 * once there were two directions - CP396's blocker, and CP397's
 * instruction to split it.
 */
export function depositSupportedNetworkCount(
    allowlist = SUPPORTED_DEPOSIT_NETWORKS
) {

    return KNOWN_NETWORKS
        .filter((network) =>
            isDepositNetworkSupported(network, allowlist))
        .length;

}


export default isDepositNetworkSupported;
