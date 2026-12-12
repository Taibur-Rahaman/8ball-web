import crypto from "crypto";

import pool from "../config/database.js";
import { depositLimitCheck } from "../services/ResponsiblePlayService.js";

// ============================================================
// DEPOSIT INTENT SERVICE - THE BENEFICIARY BINDING
// ============================================================
//
// Mints a random reference, binds it to exactly one user, and
// stores only its hash.
//
// ---- IT MOVES NO MONEY ----
// This file imports no wallet module. It contains no UPDATE
// against wallets, writes no ledger row and touches no escrow.
// Its only writable table is deposit_intents. Creating an intent
// is a statement of intent to pay, not a payment; nothing here
// can change a balance.
//
// ---- THE USER COMES FROM THE TOKEN, NEVER FROM A BODY ----
// createIntent takes userId as its FIRST positional argument,
// separate from the request payload, so a caller cannot smuggle a
// beneficiary in through the options object. The route passes
// req.userId, which authenticate.js:21 set from a verified bearer
// token. There is no code path by which request JSON reaches this
// parameter.

/**
 * Approved: 30 minutes.
 *
 * Named rather than inlined, and NOT shared with any other grace
 * constant - TournamentService deliberately keeps its expiry and
 * recovery graces separate for the same reason. A deposit window
 * and a tournament registration window mean different things and
 * must be able to move independently.
 */
export const INTENT_TTL_MS = 30 * 60_000;

/** Approved: at most three ACTIVE intents per user. */
export const MAX_ACTIVE_INTENTS = 3;

/** Approved: at most five creations per user per 10 minutes. */
export const MAX_CREATIONS_PER_WINDOW = 5;
export const CREATION_WINDOW_MS = 10 * 60_000;

/** The single asset this platform holds. */
const SUPPORTED_CURRENCY = "USDT";

/** Stable codes, safe to return to an authenticated caller. */
export const INTENT_ERROR = Object.freeze({
    INVALID_AMOUNT: "INVALID_AMOUNT",
    UNSUPPORTED_CURRENCY: "UNSUPPORTED_CURRENCY",
    WALLET_NOT_FOUND: "WALLET_NOT_FOUND",
    TOO_MANY_ACTIVE_INTENTS: "TOO_MANY_ACTIVE_INTENTS",
    RATE_LIMITED: "RATE_LIMITED",
    DEPOSIT_LIMIT_REACHED: "DEPOSIT_LIMIT_REACHED"
});


/**
 * A fresh reference.
 *
 * 32 random bytes, hex encoded - exactly the shape csrf.js:65
 * already uses for an unguessable token. 256 bits, 64 characters,
 * no sequential component and nothing derived from the user.
 *
 * ---- IT ENCODES NOTHING ----
 * Deliberately not derived from user_id, the clock, a counter or
 * the amount. A reference that encoded identity would leak it to
 * the payment rail and to anyone who saw it in a support ticket.
 *
 * @returns {string} 64 hex characters
 */
export function generateReference() {

    return crypto.randomBytes(32).toString("hex");

}


/**
 * The value actually stored.
 *
 * sha256, matching AuthService.js:38's handling of refresh
 * tokens. The plaintext is returned to the creating user once and
 * never persisted, so a read of deposit_intents yields nothing
 * that can be quoted to a payment rail.
 *
 * No salt and no key stretching, deliberately: the input is 256
 * bits of uniform randomness, so there is no dictionary to
 * precompute and nothing for a slow hash to protect against.
 *
 * @param {string} reference
 * @returns {string} 64 hex characters
 */
export function hashReference(reference) {

    return crypto
        .createHash("sha256")
        .update(String(reference), "utf8")
        .digest("hex");

}


/**
 * Validates the requested amount and currency.
 *
 * Pure, so every branch is testable without a database.
 *
 * @param {object} request
 * @returns {{valid: boolean, reason?: string, value?: object}}
 */
export function validateIntentRequest(request) {

    if (!request || typeof request !== "object" ||
        Array.isArray(request)) {

        return {
            valid: false, reason: INTENT_ERROR.INVALID_AMOUNT
        };

    }

    const { amount } = request;

    // Integer minor units, matching wallets exactly. A string, a
    // float, zero, a negative, NaN, Infinity and anything past
    // 2^53 are all refused - beyond that the value has already
    // lost precision before this function saw it, so accepting it
    // would store a figure nobody asked for.
    if (typeof amount !== "number" ||
        !Number.isSafeInteger(amount) ||
        amount <= 0) {

        return {
            valid: false, reason: INTENT_ERROR.INVALID_AMOUNT
        };

    }

    const currency =
        request.currency === undefined || request.currency === null
            ? SUPPORTED_CURRENCY
            : String(request.currency).trim().toUpperCase();

    if (currency !== SUPPORTED_CURRENCY) {

        return {
            valid: false, reason: INTENT_ERROR.UNSUPPORTED_CURRENCY
        };

    }

    return { valid: true, value: { amount, currency } };

}


/**
 * Creates a deposit intent for ONE authenticated user.
 *
 * ---- WHY THE WALLET ROW IS LOCKED ----
 * Both approved limits - at most 3 ACTIVE, at most 5 created per
 * 10 minutes - are counts, and a count followed by an insert is a
 * race: two concurrent requests both read 2, both insert, and the
 * user ends up with 4.
 *
 * The repository already has an idiom for serialising a user:
 * MatchmakingService.js:40-50 documents
 * "SELECT wallet FOR UPDATE  <- serialises this USER" and relies
 * on it for exactly this shape of guard. Taking the same lock
 * here means two concurrent creations for one user queue behind
 * each other, so the second counts what the first actually wrote.
 * Different users take different locks and do not contend.
 *
 * This is why the guard is not a naive COUNT-then-INSERT: the
 * count happens INSIDE a lock that no other creation for this
 * user can hold at the same time.
 *
 * ---- WHY THE RATE LIMIT IS COUNTED IN THE DATABASE ----
 * The existing rateLimit middleware keys on req.ip
 * (rateLimit.js:192) and holds its counters in this process's
 * memory (rateLimit.js:12). It can express neither "per
 * authenticated user" nor a guarantee that survives a second
 * instance. Counting rows inside the transaction gives both, and
 * costs one indexed query against idx_deposit_intents_user.
 *
 * @param {string} userId - from req.userId. NEVER from a body.
 * @param {object} request - { amount, currency }
 * ---- THE PLAYER'S OWN DEPOSIT LIMIT ----
 * Checked in the same transaction, after the wallet lock and after
 * the two caps above, so the amount already opened in the window
 * and the address about to be minted are read and written with no
 * other creation for this player in between. A refusal writes no
 * row. `limit` on the refusal carries the window's figures (limit,
 * used, remaining, when it resets) - the player's own, safe to show
 * them. See ResponsiblePlayService.
 *
 * @param {object} [options]
 * @param {object} [options.db]
 * @param {number} [options.ttlMs]
 * @param {Function} [options.limitCheck] - injected for tests.
 * @returns {Promise<{success: boolean, reason?: string,
 *                    reference?: string, intent?: object,
 *                    limit?: object}>}
 */
export async function createIntent(userId, request, {
    db = pool,
    ttlMs = INTENT_TTL_MS,
    limitCheck = depositLimitCheck
} = {}) {

    const validation = validateIntentRequest(request);

    if (!validation.valid) {
        return { success: false, reason: validation.reason };
    }

    const { amount, currency } = validation.value;

    const client = await db.connect();

    try {

        await client.query("BEGIN");

        // ---- serialise this user ----
        const wallet = await client.query(
            `
            SELECT user_id
            FROM wallets
            WHERE user_id = $1
            FOR UPDATE
            `,
            [userId]
        );

        if (wallet.rows.length === 0) {

            // Every registered user has a wallet
            // (AuthService.js:257), so this means the caller is
            // not a user this platform can pay. Refused rather
            // than created, because an intent whose beneficiary
            // has no wallet could never be credited anyway.
            await client.query("ROLLBACK");

            return {
                success: false,
                reason: INTENT_ERROR.WALLET_NOT_FOUND
            };

        }

        // ---- creation rate, inside the lock ----
        const recent = await client.query(
            `
            SELECT COUNT(*)::int AS n
            FROM deposit_intents
            WHERE user_id = $1
            AND created_at >
                NOW() - ($2::bigint * INTERVAL '1 millisecond')
            `,
            [userId, CREATION_WINDOW_MS]
        );

        if (recent.rows[0].n >= MAX_CREATIONS_PER_WINDOW) {

            await client.query("ROLLBACK");

            return {
                success: false, reason: INTENT_ERROR.RATE_LIMITED
            };

        }

        // ---- active cap, inside the same lock ----
        //
        // `expires_at > NOW()` matters as much as the status.
        // An ACTIVE row that is past its expiry is dead, and
        // counting it would let a stale row the cleanup sweep has
        // not reached yet block a legitimate new intent. Expiry
        // is authoritative; the sweep is only hygiene.
        const active = await client.query(
            `
            SELECT COUNT(*)::int AS n
            FROM deposit_intents
            WHERE user_id = $1
            AND status = 'ACTIVE'
            AND expires_at > NOW()
            `,
            [userId]
        );

        if (active.rows[0].n >= MAX_ACTIVE_INTENTS) {

            await client.query("ROLLBACK");

            return {
                success: false,
                reason: INTENT_ERROR.TOO_MANY_ACTIVE_INTENTS
            };

        }

        // ---- the player's own deposit limit, inside the same lock ----
        const limit = await limitCheck(client, userId, amount);

        if (!limit.allowed) {

            await client.query("ROLLBACK");

            return {
                success: false,
                reason: INTENT_ERROR.DEPOSIT_LIMIT_REACHED,
                limit: limit.limit
            };

        }

        // ---- mint ----
        //
        // The plaintext exists only in this function's scope and
        // in the response it produces. Only the hash is written.
        const reference = generateReference();

        const inserted = await client.query(
            `
            INSERT INTO deposit_intents (
                user_id,
                reference_hash,
                status,
                currency,
                amount,
                expires_at
            )
            VALUES (
                $1, $2, 'ACTIVE', $3, $4,
                NOW() + ($5::bigint * INTERVAL '1 millisecond')
            )
            RETURNING id, status, currency, amount,
                      expires_at, created_at
            `,
            [
                userId,
                hashReference(reference),
                currency,
                amount,
                ttlMs
            ]
        );

        await client.query("COMMIT");

        return {
            success: true,
            reference,
            intent: inserted.rows[0]
        };

    } catch (error) {

        await client.query("ROLLBACK").catch(() => {});

        throw error;

    } finally {

        client.release();

    }

}


export default createIntent;
