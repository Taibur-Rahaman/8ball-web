import pool from "../config/database.js";

import {
    canonicalNetwork,
    isKnownNetwork,
    isSupportedNetwork,
    validateAddress
} from "./NetworkRegistry.js";
import { effectivePayoutNetworks }
    from "../config/moneyRails.js";
import { SUPPORTED_PAYOUT_NETWORKS }
    from "./PayoutProviderContract.js";

/**
 * Networks a payout destination may be saved for (Step497
 * audit). The live source allowlist (empty today - money
 * OFF) PLUS the sandbox env list when, and only when, the
 * triple gate in config/moneyRails.js is open
 * (NOWPAYMENTS_ENV=sandbox + payout flag + named sandbox
 * networks). Payout execution already honoured the sandbox
 * list; destination creation did not, so a sandbox payout
 * could never be tested end to end - the address could not
 * be saved. In live mode effectivePayoutNetworks(env, [])
 * is always empty, so this can never widen the live rail.
 */
export function payoutDestinationNetworks(env = process.env) {
    return Object.freeze([...new Set([
        ...SUPPORTED_PAYOUT_NETWORKS,
        ...effectivePayoutNetworks(env, [])
    ])]);
}

// ============================================================
// WITHDRAWAL DESTINATIONS - OWNERSHIP, AND NOTHING ELSE
// ============================================================
//
// CP180.1. Create a destination, archive one, and answer whether
// a given user may aim a withdrawal at it.
//
// ---- IT MOVES NO MONEY ----
// No wallet, no escrow, no ledger row, no balance column. The
// only tables it touches are withdrawal_destinations and, to read
// it, nothing else. A destination is a fact about WHERE, never
// about how much - the accounting that eventually acts on one
// arrives in CP180.2.
//
// ---- IMMUTABILITY IS NOW AN ABSENCE *AND* A TRIGGER ----
//
// CP180.1 wrote here that immutability rested on an absence -
// no statement in this repository updates address, network or
// asset - and that making this the one table with a trigger
// would move its rules somewhere nobody reads.
//
// CP220 overruled that and added one: migration 021 creates
// trg_destination_immutable, BEFORE UPDATE ON
// withdrawal_destinations, FOR EACH ROW, calling
// refuse_destination_mutation() which raises. The reasoning
// changed because an absence only holds while every future
// writer remembers it, and a redirected payout is not a defect
// anybody gets to discover twice.
//
// So the guarantee now rests on three things, all checked: the
// single UPDATE below touches archived_at only,
// WithdrawalDestinationTest scans the production tree for any
// other writer, and the database refuses regardless of what the
// application believes.
//
// ---- THE OWNER COMES FROM THE TOKEN, NEVER FROM A BODY ----
// Every function here takes userId as its FIRST positional
// argument, separate from the payload, exactly as
// reserveWithdrawal does. A caller cannot smuggle an owner in
// through the options object, and no branch reads a userId,
// walletId, email or username from a request.

/** Bounds, matching migration 013 exactly. */
const NETWORK_MAX = 30;
const ADDRESS_MAX = 128;

/** The only asset this platform holds. GDD section 24. */
export const SUPPORTED_ASSET = "USDT";

/** Stable codes, safe to return to an authenticated caller. */
export const DESTINATION_ERROR = Object.freeze({
    INVALID_NETWORK: "INVALID_NETWORK",
    INVALID_ADDRESS: "INVALID_ADDRESS",
    UNSUPPORTED_ASSET: "UNSUPPORTED_ASSET",
    DESTINATION_NOT_FOUND: "DESTINATION_NOT_FOUND",
    NOT_DESTINATION_OWNER: "NOT_DESTINATION_OWNER",
    DESTINATION_ARCHIVED: "DESTINATION_ARCHIVED",
    NETWORK_MISMATCH: "NETWORK_MISMATCH",
    ASSET_MISMATCH: "ASSET_MISMATCH",

    // ---- CP228 ----
    //
    // Three refusals that used to be one silent acceptance.
    // Separate codes because they call for three different
    // operator responses: a name nobody recognises, a chain
    // nobody approved, and an approved chain nobody can check
    // addresses for.
    UNKNOWN_NETWORK: "UNKNOWN_NETWORK",
    NETWORK_NOT_SUPPORTED: "NETWORK_NOT_SUPPORTED",
    NO_ADDRESS_VALIDATOR: "NO_ADDRESS_VALIDATOR"
});

/** PostgreSQL unique violation. */
const UNIQUE_VIOLATION = "23505";

/** The index migration 013 created, matched by NAME. */
const ACTIVE_INDEX = "idx_withdrawal_destinations_active";

const text = (value, max) =>
    typeof value === "string" &&
    value.trim() !== "" &&
    value.trim().length <= max
        ? value.trim()
        : null;

/**
 * Validates a proposed destination.
 *
 * Pure, so every branch is testable without a database and a
 * malformed request is refused before a row is written.
 *
 * ---- CP180.1 DELIBERATELY DID NOT CHECK THE ADDRESS FORMAT ----
 *
 * Its reasoning was right at the time: validation is
 * chain-specific, no rail had been chosen, and a regex written
 * then would be read later as proof the value is well formed
 * when it is only proof that it matched a guess.
 *
 * ---- CP220 REMOVED THAT REASON. NOTHING JOINED THEM. ----
 *
 * CP220 built the canonical network vocabulary, the per-network
 * validator contract and the fail-closed NO_VALIDATOR rule. This
 * function never learned about any of it, so the deliberate
 * absence outlived the reason for it - and the result was
 * demonstrable rather than theoretical:
 *
 *     createDestination(u, { network: "TRON",
 *                            address: "banana-not-an-address" })
 *     -> success, and an IMMUTABLE row
 *
 * An alias network, a nonsense address, and a row that migration
 * 021 then makes permanent. It could not move money - no payout
 * rail exists - but the destinations table is what a future rail
 * reads, and seeding it now with unvalidated rows means the day
 * a rail is switched on there are already destinations pointing
 * at strings nobody checked.
 *
 * ---- SO THE ORDER IS NOW EXPLICIT ----
 *
 *   1. shape        network and address are bounded strings
 *   2. canonical    the network resolves to a known identifier
 *   3. known        it is in the registry's vocabulary
 *   4. supported    it is on the payout allowlist
 *   5. validator    that network has one registered
 *   6. address      it passes THAT network's validator
 *   7. only then    a row may be written
 *
 * Each rung is reachable only through the one below. An alias
 * cannot reach the allowlist, an unapproved chain cannot reach a
 * validator, and an unvalidated address cannot reach the table.
 *
 * With both allowlists empty and no validator registered - which
 * is production today - this refuses EVERY destination at rung 4.
 * That is the correct posture and it is asserted, not hoped for.
 *
 * @param {object} request - { network, address, asset? }
 * @param {object} [options] - { rail } test injection only
 * @returns {{valid: boolean, reason?: string, value?: object}}
 */
export function validateDestination(request, {
    rail = "PAYOUT",
    allowlist = undefined,
    env = process.env
} = {}) {

    // No explicit allowlist: the payout destination networks
    // for this process (live source list + gated sandbox
    // list). An injected allowlist still wins, for tests.
    if (allowlist === undefined && rail === "PAYOUT") {
        allowlist = payoutDestinationNetworks(env);
    }

    if (!request || typeof request !== "object" ||
        Array.isArray(request)) {

        return {
            valid: false,
            reason: DESTINATION_ERROR.INVALID_NETWORK
        };

    }

    const network = text(request.network, NETWORK_MAX);

    if (network === null) {
        return {
            valid: false,
            reason: DESTINATION_ERROR.INVALID_NETWORK
        };
    }

    const address = text(request.address, ADDRESS_MAX);

    if (address === null) {
        return {
            valid: false,
            reason: DESTINATION_ERROR.INVALID_ADDRESS
        };
    }

    // Defaulted rather than required, matching how withdrawals
    // treats currency: a caller that names nothing gets the only
    // asset there is, and a caller that names another one is
    // refused rather than quietly corrected.
    const asset = request.asset === undefined
        ? SUPPORTED_ASSET
        : request.asset;

    if (asset !== SUPPORTED_ASSET) {
        return {
            valid: false,
            reason: DESTINATION_ERROR.UNSUPPORTED_ASSET
        };
    }

    // ---- 2. CANONICAL ----
    //
    // "TRON", "TRC20" and "tron" are not the canonical identifier
    // and resolve to null. "usdt_tron" IS the identifier in a
    // different case and resolves. The distinction matters: one
    // is a guess about which chain somebody meant, the other is
    // the same name written differently.
    const canonical = canonicalNetwork(network);

    if (canonical === null) {
        return {
            valid: false,
            reason: DESTINATION_ERROR.INVALID_NETWORK
        };
    }

    // ---- 3. KNOWN ----
    if (!isKnownNetwork(canonical)) {
        return {
            valid: false,
            reason: DESTINATION_ERROR.UNKNOWN_NETWORK
        };
    }

    // ---- 4. SUPPORTED ----
    //
    // Known is not supported. Six networks are known; none is on
    // an allowlist, so this is where production refuses.
    // `allowlist` is injectable for the reason CP220's own
    // allowlists are: the ACCEPTANCE path has to be reachable by
    // a test, or the only thing a suite can observe is a refusal
    // and every assertion above passes vacuously. It cannot
    // alter configuration - no production caller passes one, and
    // A23/A24 assert the real allowlists are still empty after
    // the suite has finished injecting.
    if (!isSupportedNetwork(canonical, {
        direction: rail, allowlist
    })) {
        return {
            valid: false,
            reason: DESTINATION_ERROR.NETWORK_NOT_SUPPORTED
        };
    }

    // ---- 5 and 6. VALIDATOR, THEN THE ADDRESS ----
    //
    // Delegated to CP220 rather than reimplemented. One validator
    // that is wrong is a bug; two that disagree is a payout to an
    // address nobody checked. `validateAddress` refuses a
    // supported network with no registered validator - it does
    // not fall back to the shared shape rules - and returns the
    // validator's canonical form.
    const checked = validateAddress(canonical, address,
        { direction: rail, allowlist });

    if (!checked.valid) {
        return {
            valid: false,
            reason: checked.reason === "NETWORK_HAS_NO_VALIDATOR"
                ? DESTINATION_ERROR.NO_ADDRESS_VALIDATOR
                : DESTINATION_ERROR.INVALID_ADDRESS
        };
    }

    // The CANONICAL network and the validator's canonical address
    // are what get stored. A row must not record the spelling the
    // caller happened to use, or two spellings of one destination
    // would be two rows and the unique index would not see them
    // as the same place.
    return {
        valid: true,
        value: {
            network: checked.network,
            address: checked.address,
            asset
        }
    };

}

/**
 * Records a destination for one user.
 *
 * A repeat of an active (user, network, address) is answered with
 * the row that already exists rather than a conflict - the same
 * shape reserveWithdrawal uses for a repeated idempotency key,
 * and for the same reason: the thing the caller asked for is
 * already true, and answering with an error invites a retry loop
 * against something that worked.
 *
 * @param {string} userId - from req.userId. NEVER from a body.
 * @param {object} request - { network, address, asset? }
 * @param {object} [options]
 * @returns {Promise<{success: boolean, reason?: string,
 *                    duplicate?: boolean, destination?: object}>}
 */
export async function createDestination(userId, request, {
    db = pool,
    rail = "PAYOUT",
    allowlist = undefined,
    env = process.env
} = {}) {

    // ---- NOTHING IS WRITTEN BEFORE THIS RETURNS TRUE ----
    //
    // The INSERT below is the only statement in this function,
    // and it is unreachable while validation refuses. A12 and A13
    // assert that against a real database rather than by reading.
    const validation = validateDestination(request,
        { rail, allowlist, env });

    if (!validation.valid) {
        return { success: false, reason: validation.reason };
    }

    const { network, address, asset } = validation.value;

    try {

        const created = await db.query(
            `
            INSERT INTO withdrawal_destinations
                (user_id, network, address, asset)
            VALUES ($1, $2, $3, $4)
            RETURNING *
            `,
            [userId, network, address, asset]
        );

        return {
            success: true,
            duplicate: false,
            destination: created.rows[0]
        };

    } catch (error) {

        // Matched by index NAME so a different unique violation -
        // one from some future constraint - is never silently
        // reported as an existing destination.
        if (error.code !== UNIQUE_VIOLATION ||
            !String(error.constraint || "").includes(ACTIVE_INDEX)) {

            throw error;

        }

        const existing = await db.query(
            `
            SELECT *
            FROM withdrawal_destinations
            WHERE user_id = $1
            AND network = $2
            AND address = $3
            AND archived_at IS NULL
            `,
            [userId, network, address]
        );

        return {
            success: true,
            duplicate: true,
            destination: existing.rows[0] || null
        };

    }

}

/**
 * Retires a destination. The ONLY lifecycle operation.
 *
 * ---- THIS IS THE FILE'S ONLY UPDATE ----
 * It sets archived_at and nothing else. address, network and
 * asset do not appear in the SET clause, and no other statement
 * in this repository updates this table - which is the whole of
 * the immutability guarantee, checked by a source scanner rather
 * than asserted in a comment.
 *
 * Scoped by user_id as well as id, so a caller naming a
 * stranger's destination matches no row and is refused without
 * ever reading it. Guarded on archived_at IS NULL so a repeated
 * archive is reported rather than re-stamped with a later time -
 * the original retirement is the fact worth keeping.
 */
export async function archiveDestination(userId, destinationId, {
    db = pool
} = {}) {

    if (typeof destinationId !== "string" ||
        destinationId.trim() === "") {

        return {
            success: false,
            reason: DESTINATION_ERROR.DESTINATION_NOT_FOUND
        };

    }

    const archived = await db.query(
        `
        UPDATE withdrawal_destinations
        SET archived_at = NOW()
        WHERE id = $1
        AND user_id = $2
        AND archived_at IS NULL
        RETURNING *
        `,
        [destinationId, userId]
    );

    if (archived.rows.length === 1) {

        return { success: true, destination: archived.rows[0] };

    }

    // Nothing was archived. Distinguish "not yours or not there"
    // from "already archived" by reading the row WITHOUT the
    // owner filter - and then refusing on ownership, so a caller
    // probing ids learns only that they do not own it.
    const found = await db.query(
        `
        SELECT user_id, archived_at
        FROM withdrawal_destinations
        WHERE id = $1
        `,
        [destinationId]
    );

    if (found.rows.length === 0) {
        return {
            success: false,
            reason: DESTINATION_ERROR.DESTINATION_NOT_FOUND
        };
    }

    if (found.rows[0].user_id !== userId) {
        return {
            success: false,
            reason: DESTINATION_ERROR.NOT_DESTINATION_OWNER
        };
    }

    return {
        success: false,
        reason: DESTINATION_ERROR.DESTINATION_ARCHIVED
    };

}

/**
 * The destination a user may aim a withdrawal at.
 *
 * Ownership is resolved from THE ROW, never from the request: the
 * caller supplies an id and their own verified user id, and the
 * two must agree. A caller naming a stranger's destination is
 * refused before anything else is read.
 *
 * Accepts an optional `client` so a caller inside a transaction
 * can re-check ownership under the same lock it already holds -
 * which is what stops a destination being swapped between
 * reservation and send.
 */
export async function getOwnedDestination(userId, destinationId, {
    db = pool
} = {}) {

    if (typeof destinationId !== "string" ||
        destinationId.trim() === "") {

        return {
            success: false,
            reason: DESTINATION_ERROR.DESTINATION_NOT_FOUND
        };

    }

    const found = await db.query(
        `
        SELECT *
        FROM withdrawal_destinations
        WHERE id = $1
        `,
        [destinationId]
    );

    if (found.rows.length === 0) {
        return {
            success: false,
            reason: DESTINATION_ERROR.DESTINATION_NOT_FOUND
        };
    }

    const destination = found.rows[0];

    if (destination.user_id !== userId) {
        return {
            success: false,
            reason: DESTINATION_ERROR.NOT_DESTINATION_OWNER
        };
    }

    if (destination.archived_at !== null) {
        return {
            success: false,
            reason: DESTINATION_ERROR.DESTINATION_ARCHIVED
        };
    }

    return { success: true, destination };

}

/**
 * May this destination receive this withdrawal?
 *
 * Pure. The asset must be the one the wallet holds, and the
 * network must be the one the withdrawal was raised against -
 * a payout aimed at the right address on the wrong chain is
 * money sent nowhere recoverable.
 *
 * Called with the destination already fetched by
 * getOwnedDestination, so ownership is settled before this runs
 * and this never has to re-check it.
 */
export function checkDestinationMatches(destination, {
    currency = SUPPORTED_ASSET,
    network = null
} = {}) {

    if (!destination) {
        return {
            ok: false,
            reason: DESTINATION_ERROR.DESTINATION_NOT_FOUND
        };
    }

    if (destination.asset !== currency) {
        return {
            ok: false,
            reason: DESTINATION_ERROR.ASSET_MISMATCH
        };
    }

    // A caller that names no network is asking "is this usable at
    // all", which is answered by the asset alone. A caller that
    // names one is asking "is it usable for THIS payout", and a
    // mismatch is refused.
    if (network !== null && destination.network !== network) {
        return {
            ok: false,
            reason: DESTINATION_ERROR.NETWORK_MISMATCH
        };
    }

    return { ok: true, reason: null };

}

export default getOwnedDestination;
