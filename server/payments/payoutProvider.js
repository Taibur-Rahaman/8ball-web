import { WITHDRAWAL_SEND_IMPLEMENTED } from "../config/payments.js";

// ============================================================
// PAYOUT RAIL BOUNDARY - AN INTERFACE AND A REFUSAL
// ============================================================
//
// CP180.1. The shape a sending rail would have to satisfy, and a
// default implementation that satisfies none of it.
//
// ---- NOTHING HERE SENDS ANYTHING ----
// No fetch, no http, no socket, no SDK, no package dependency, no
// credential, no address, no key, no chain. The only import is a
// boolean from config/payments.js. PaymentSecurityScannerTest F1
// scans this whole layer for named rails and finds none, because
// naming one would bake a guess into the boundary before the
// choice is made.
//
// ---- WHY THE DEFAULT IS A REFUSAL AND NOT A STUB ----
// A stub that returned a fabricated success would be the single
// most dangerous object in this repository: every caller above it
// would record a payout that never happened, and the withdrawal
// would reach PAID with a made-up identifier. So the default
// THROWS on every method. Code that forgets to check the posture
// fails loudly instead of lying.
//
// ---- WHY THERE IS NO REGISTRY ----
// The obvious design is a map of rails selected by an environment
// variable. That is exactly what must not exist here. A registry
// makes "which rail is live" a deployment detail, and the failure
// mode is silent and one-directional - a value copied between
// environments starts real payouts on a host holding real
// balances.
//
// resolveProvider() therefore has no parameters, no lookup and no
// branch that can reach anything but the refusal while
// WITHDRAWAL_SEND_IMPLEMENTED is false. Adding a real rail means
// editing this file in a diff, next to this comment.

/** Stable codes. Safe to log. */
export const PAYOUT_ERROR = Object.freeze({
    NOT_IMPLEMENTED: "PAYOUT_PROVIDER_NOT_IMPLEMENTED"
});

function refuse(operation) {

    const error = new Error(
        `Payout rail is not implemented; refused: ${operation}`);

    error.code = PAYOUT_ERROR.NOT_IMPLEMENTED;
    error.operation = operation;

    throw error;

}

/**
 * The interface a real rail would implement.
 *
 * submit({ operationId, amount, currency, destination })
 *   operationId is withdrawals.id - server-generated, immutable,
 *   one per withdrawal forever (migration 012 section 6). It is
 *   the rail's idempotency key, so a resubmission of the same
 *   operation must be the same operation to the rail, never a
 *   second transfer.
 *
 * lookup(operationId)
 *   The recovery primitive. After a crash the only safe question
 *   is "what happened to THIS operation", asked by an identifier
 *   we generated and still hold. A rail that cannot answer it is
 *   not acceptable - CP161 recorded that requirement before any
 *   rail was considered.
 *
 * status(provider, providerTxId)
 *   The reconciliation primitive, against the rail's own
 *   identifier for a transfer it accepted. Separate from
 *   operationId on purpose: one is ours and exists from the
 *   moment the row does, the other is theirs and may not exist
 *   yet - which is precisely what SUBMITTING means.
 */
export const NullPayoutProvider = Object.freeze({

    name: "NONE",

    implemented: false,

    submit() {
        return refuse("submit");
    },

    lookup() {
        return refuse("lookup");
    },

    status() {
        return refuse("status");
    }

});

/**
 * The rail this process will use.
 *
 * While WITHDRAWAL_SEND_IMPLEMENTED is false this returns the
 * refusal and cannot return anything else: there is no argument,
 * no environment read and no second branch. When a rail is built,
 * the `if` below is where it is wired, and CP179's constant is
 * what has to be flipped first - two edits, both reviewed.
 *
 * @returns {object} an object satisfying the interface above
 */
export function resolveProvider() {

    if (!WITHDRAWAL_SEND_IMPLEMENTED) {
        return NullPayoutProvider;
    }

    // Unreachable while the constant is false. Left as a refusal
    // rather than a TODO so that flipping the constant WITHOUT
    // building a rail fails closed instead of falling through to
    // undefined.
    return NullPayoutProvider;

}

/** Is a rail capable of sending available in this process? */
export function isSendAvailable() {
    return WITHDRAWAL_SEND_IMPLEMENTED &&
        resolveProvider().implemented === true;
}

export default resolveProvider;
