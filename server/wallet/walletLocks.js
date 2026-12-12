// ============================================================
// ONE WALLET LOCK ORDER FOR EVERY MULTI-WALLET TRANSACTION
// (P1F-116)
// ============================================================
//
// P1F-111 reproduced three real PostgreSQL deadlocks (40P01):
// paid 1v1 settlement locked its two wallets in user_id order,
// while tournament finalisation and the tournament refund loop
// locked wallets in escrow-id or prize-recipient order. Two
// transactions sharing two wallets could each hold one and wait
// for the other.
//
// The fix is one convention: a transaction that needs several
// wallets locks ALL of them, in ascending user_id order, BEFORE it
// changes any balance. This module is that convention.
//
// ---- WHY ONE STATEMENT PER WALLET ----
// Each wallet is locked by its own
//     SELECT ... FROM wallets WHERE user_id = $1 FOR UPDATE
// and each is awaited before the next is sent, so the order the
// rows are locked in IS the order of the loop below. It does not
// depend on how PostgreSQL executes an ORDER BY.
//
// ---- WHY A STRING SORT IS THE POSTGRESQL ORDER ----
// wallets.user_id is a UUID column (migration 002). PostgreSQL
// compares uuid values byte by byte. Canonical lowercase uuid text
// is those bytes in hex, with the hyphens at fixed positions, so
// JavaScript's default (UTF-16 code unit) sort of canonical
// lowercase uuids is exactly the uuid order. Anything that is not
// a canonical uuid is refused rather than guessed at.
//
// ---- WHAT THIS DOES NOT DO ----
// No import, so it cannot reach a pool. It never connects, never
// opens, commits or rolls back a transaction, never writes a
// balance, and never swallows a database error: a failed lock
// statement rejects, and the caller's own catch rolls back. A
// missing wallet is RETURNED, not thrown, so each caller keeps its
// own existing error message.

const CANONICAL_UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The one lock statement. One wallet per execution. */
export const WALLET_LOCK_SQL =
    "SELECT user_id, available_balance, locked_balance " +
    "FROM wallets WHERE user_id = $1 FOR UPDATE";

/**
 * Pure: validates, lowercases, sorts and de-duplicates.
 *
 * @param {string[]} userIds
 * @returns {string[]} canonical lowercase ids, ascending, unique
 */
export function walletLockOrder(userIds) {

    if (!Array.isArray(userIds)) {
        throw new TypeError("walletLockOrder needs an array of user ids.");
    }

    const ids = userIds.map((id) => {

        if (typeof id !== "string") {
            throw new TypeError(
                "A wallet owner id must be a string uuid.");
        }

        const lower = id.toLowerCase();

        if (!CANONICAL_UUID.test(lower)) {
            throw new Error(
                `A wallet owner id must be a canonical uuid: ${id}`);
        }

        return lower;

    });

    ids.sort();

    return ids.filter((id, index) => index === 0 || id !== ids[index - 1]);

}

/**
 * Locks every listed wallet, one statement each, in ascending
 * user_id order, on the caller's transaction client.
 *
 * @param {{query: Function}} client - the caller's OPEN transaction
 * @param {string[]} userIds - may be unsorted and contain duplicates
 * @returns {Promise<{order: string[], rows: object[],
 *          missing: string[]}>}
 */
export async function lockWalletsInOrder(client, userIds) {

    if (!client || typeof client.query !== "function") {
        throw new Error(
            "lockWalletsInOrder needs the caller's transaction client.");
    }

    // Validated in full BEFORE the first lock is requested.
    const order = walletLockOrder(userIds);

    const rows = [];
    const missing = [];

    for (const userId of order) {

        const result = await client.query(WALLET_LOCK_SQL, [userId]);

        if (result.rows.length === 0) {
            missing.push(userId);
        } else {
            rows.push(result.rows[0]);
        }

    }

    return { order, rows, missing };

}
