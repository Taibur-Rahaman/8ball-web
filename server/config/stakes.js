// ============================================================
// STAKE CONFIGURATION - server authoritative
// ============================================================
//
// The permitted entry fees for a paid match. The client may
// REQUEST a stake; only this file decides whether it exists.
//
// ---- why an allowlist and not a range ----
// A range check still lets a client invent a stake nobody else
// will ever queue at. Matchmaking pairs players on exact
// entry_fee equality, so a novel amount creates a match with no
// possible opponent - and its escrow stays LOCKED, because there
// is no release path yet. An allowlist means every stake a
// player can reach is one other players can also reach.
//
// ---- units ----
// Smallest units, integer only. 1 USDT = 1,000,000.
// Never a float: monetary values in this codebase are BIGINT
// end to end (matches.entry_fee, escrows.amount, wallet
// balances), and a float would silently lose precision on the
// way in.
//
// Adding a stake here is the ONLY supported way to introduce
// one. Do not hard-code amounts at call sites.

/** 1 USDT expressed in smallest units. */
export const UNITS_PER_USDT = 1_000_000;

/**
 * Every stake a 1v1 match may be played for.
 *
 * The sixteen venues (2026-12-07). Entry starts at 1 USDT and
 * doubles at every venue, so the list is 2^0 .. 2^15 USDT. These
 * MUST stay in step with the client's presentation tiers in
 * src/match/StakeConfig.js - a tier offered in the lobby but
 * absent here is unplayable, and a fee allowed here but absent
 * there is unreachable. StakeConfigTest asserts the two lists match
 * exactly.
 *
 * This file remains the authority. StakeConfig.js decides only
 * what a player is SHOWN; isAllowedEntryFee() below decides what
 * a player may actually be charged.
 *
 * Written out rather than generated with a loop, so the exact set
 * is readable here and a review sees every amount it approves.
 *
 *   london          1 USDT     cairo         128 USDT
 *   sydney          2 USDT     dubai         256 USDT
 *   lisbon          4 USDT     shanghai      512 USDT
 *   tokyo           8 USDT     paris       1,024 USDT
 *   las-vegas      16 USDT     rio         2,048 USDT
 *   jakarta        32 USDT     istanbul    4,096 USDT
 *   toronto        64 USDT     venice      8,192 USDT
 *                              monaco     16,384 USDT
 *                              manhattan  32,768 USDT
 *
 * The largest, 32,768 USDT, is 32,768,000,000 units - far inside
 * Number.MAX_SAFE_INTEGER and BIGINT, and so is a 16-player pot of
 * it (524,288 USDT).
 */
export const ALLOWED_ENTRY_FEES = new Set([
    1_000_000,
    2_000_000,
    4_000_000,
    8_000_000,
    16_000_000,
    32_000_000,
    64_000_000,
    128_000_000,
    256_000_000,
    512_000_000,
    1_024_000_000,
    2_048_000_000,
    4_096_000_000,
    8_192_000_000,
    16_384_000_000,
    32_768_000_000
]);

/**
 * Server-side gate for a requested stake.
 *
 * Number.isInteger() does the heavy lifting: it rejects floats,
 * NaN, Infinity, and every non-number (strings, null, undefined,
 * objects) without coercing any of them. Numerically-equal
 * literals such as 2e6 and 0x1E8480 ARE 2000000 and are
 * therefore accepted - they are the same value, not a different
 * one.
 *
 * @param {*} value - untrusted, straight off the wire.
 * @returns {boolean}
 */
export function isAllowedEntryFee(value) {

    return (
        Number.isInteger(value) &&
        ALLOWED_ENTRY_FEES.has(value)
    );

}

/** Human-readable list for error messages and client hints. */
export function allowedEntryFeeList() {
    return [...ALLOWED_ENTRY_FEES].sort((a, b) => a - b);
}
