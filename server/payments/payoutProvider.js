import { WITHDRAWAL_SEND_IMPLEMENTED } from "../config/payments.js";
import {
    effectivePayoutNetworks,
    payoutRailEnabled
} from "../config/moneyRails.js";
import {
    PAYOUT_ERROR,
    SUPPORTED_PAYOUT_NETWORKS
} from "./PayoutProviderContract.js";
import {
    createNowPaymentsPayoutProvider
} from "../providers/nowpayments-payout/provider.js";

// ============================================================
// PAYOUT RAIL BOUNDARY - WIRED STEP 406, OFF BY DEFAULT
// ============================================================
//
// CP180.1 built this as an interface and a refusal. Step 406
// wires the NOWPayments payout provider behind the moneyRails
// gates (config/moneyRails.js):
//
//   NOWPAYMENTS_PAYOUT_ENABLED=true (literal)
//   NOWPAYMENTS_ENV=sandbox|live (explicit)
//   sandbox: networks from the sandbox env list
//   live:    SUPPORTED_PAYOUT_NETWORKS (empty today)
//
// While any gate is unset - the current posture -
// resolveProvider() returns NullPayoutProvider, which THROWS
// on every method. A stub that returned a fabricated success
// would still be the most dangerous object in this
// repository, so the default remains a loud refusal, never a
// quiet fake.
//
// The provider itself re-checks the enable flag, the
// allowlist, credentials and the instant policy before any
// socket, so this resolver is not the only guard.
//
// Destination resolution: the contract request carries
// destinationId, never an address. The resolver below reads
// the immutable withdrawal_destinations row server-side
// (lazy pool import, so importing this module binds no
// database) and returns address + network; the provider
// refuses a network mismatch.

/** Stable codes. Safe to log. Defined in the contract
 * (Step 406 cycle break), re-exported here unchanged. */
export { PAYOUT_ERROR };

function refuse(operation) {

    const error = new Error(
        `Payout rail is not implemented; refused: ${operation}`);

    error.code = PAYOUT_ERROR.NOT_IMPLEMENTED;
    error.operation = operation;

    throw error;

}

/**
 * The interface a real rail implements.
 *
 * submit({ operationId, amount, currency, destinationId,
 *          network, asset, userId }, approval)
 *   operationId is withdrawals.id - server-generated,
 *   immutable, one per withdrawal forever (migration 012
 *   section 6). It is the rail's idempotency identity.
 *   approval carries server-side approver facts for
 *   above-threshold amounts (policy.js self-approval ban).
 *
 * lookup(operationId)
 *   The recovery primitive by our id. NOWPayments cannot
 *   answer it; it returns UNKNOWN honestly and recovery
 *   falls back to status(providerReference).
 *
 * status(providerReference)
 *   The reconciliation primitive, against the rail's own
 *   withdrawal id stored at submission (migration 083).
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

async function resolveDestinationFromDb(destinationId, db) {
    const database = db ??
        (await import("../config/database.js")).default;
    const result = await database.query(
        `SELECT address, network, asset
           FROM withdrawal_destinations
          WHERE id = $1`,
        [destinationId]);
    const row = result.rows[0];
    if (!row) {
        return null;
    }
    return {
        address: row.address,
        network: row.network,
        asset: row.asset
    };
}

/**
 * The rail this process will use.
 *
 * No argument in production: env is process.env, read per
 * call so posture is never a stale snapshot. Tests may pass
 * an env and injected fetch/db/resolver; injecting buys a
 * caller nothing in production because the enable flag,
 * allowlist, credentials and policy are re-checked inside
 * the provider before any socket.
 *
 * @returns {object} NullPayoutProvider while OFF, else the
 *   NOWPayments payout provider (implemented only when every
 *   gate holds).
 */
export function resolveProvider(env = process.env, deps = {}) {

    if (!WITHDRAWAL_SEND_IMPLEMENTED ||
        !payoutRailEnabled(env)) {
        return NullPayoutProvider;
    }

    const networks = deps.networks ??
        effectivePayoutNetworks(env, SUPPORTED_PAYOUT_NETWORKS);

    if (!Array.isArray(networks) || networks.length === 0) {
        return NullPayoutProvider;
    }

    return createNowPaymentsPayoutProvider({
        env,
        networks,
        // No fetch default here: the provider boundary owns
        // its own socket default (CommercialMoneyRail DP3).
        ...(deps.fetchImpl
            ? { fetchImpl: deps.fetchImpl }
            : {}),
        resolveDestination: deps.resolveDestination ??
            ((destinationId) =>
                resolveDestinationFromDb(destinationId, deps.db)),
        ...(deps.now ? { now: deps.now } : {}),
        ...(deps.timeoutMs
            ? { timeoutMs: deps.timeoutMs }
            : {})
    });

}

/** Is a rail capable of sending available in this process? */
export function isSendAvailable(env = process.env) {
    return WITHDRAWAL_SEND_IMPLEMENTED &&
        resolveProvider(env).implemented === true;
}

export default resolveProvider;
