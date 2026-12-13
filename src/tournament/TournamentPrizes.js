// ============================================================
// TOURNAMENT PRIZE DISTRIBUTION - pure
// ============================================================
//
// Splits a collected prize pool between the top placings.
//
// ---- PURE ----
// No database, no wallet, no clock. Takes a pool and a standings
// list, returns who is owed what. The SERVER calls this inside
// the finalisation transaction; nothing here moves money.
//
// ---- INTEGER ONLY ----
// Every figure is smallest units (1 USDT = 1,000,000) and every
// operation is integer arithmetic. A percentage is applied as
// basis points with Math.floor, never as a float multiply, so
// the same pool always splits the same way on every machine.
//
// ---- CONSERVATION IS THE POINT ----
// sum(payouts) === pool, exactly, for every pool and every
// bracket size. Rounding remainders are not discarded and not
// distributed "fairly" - they go to first place, deterministically
// - because money that rounds away is money destroyed, and an
// escrow that cannot be fully released stays locked forever.
//
// ---- THE PLATFORM FEE IS TAKEN BEFORE THIS MODULE SEES THE POOL ----
// Decided 2026-12-06 (Javed): the platform keeps 10% of the pot in
// 1v1 and in tournaments. The SERVER takes the fee first —
// TournamentService.finalize() subtracts platformFeeUnits(pool)
// and records it in `platform_fees` (migration 037) — and passes
// only the NET pool to distribute() here. So this module's
// conservation invariant is sum(payouts) === the net pool it was
// handed, and the full-pool equation is wallets + platform_fees +
// escrows === deposits. PLATFORM_FEE_BPS is therefore deliberately
// not imported here: this module splits whatever net pool it is
// given.
//
// NOTE (corrected 2026-12-13): this comment previously claimed
// there was no platform fee, that settlement paid the FULL pot and
// that no house wallet existed. That was stale — the fee was decided
// on 2026-12-06 and the tournament tests that asserted full-pool
// prizes were re-baselined to the fee + winner-takes-all spec on
// 2026-12-13. Do not revive the "no fee" reading without a new
// product decision and a matching change to TournamentService,
// the fee ledger and the settlement tests.

/**
 * Placement shares in basis points. 10,000 bps = 100%.
 *
 * Ordered best-first. The list also defines how many placings
 * are paid: a bracket with fewer distinct placings than this
 * simply pays the ones it has, and the shares are renormalised
 * so the pool is still fully distributed.
 */
// ---- WINNER TAKES ALL (decided 2026-12-06) ----
//
// The 4X / 8X / 16X lobby modes are sold as "winner gets 3.6x /
// 7.2x / 14.4x the entry": the whole net pool to the champion. The
// earlier 70/20/10 split is gone. Everything below still works for
// any table of shares, so a future change is this one line.
export const PRIZE_SHARES_BPS = Object.freeze([10_000]);

const BPS_TOTAL = 10_000;

/**
 * How many placings a bracket of this size can actually pay.
 *
 * A 4-player single-elimination bracket has a champion, a
 * runner-up and TWO tied semi-final losers - there is no
 * third-place play-off, so there is no distinct third place to
 * pay. It therefore pays two placings.
 *
 * @param {number} size
 * @returns {number}
 */
export function payablePlacings(size) {

    // A 4-player bracket has no distinct third place, so it can
    // never pay more than two placings, whatever the table says.
    if (size <= 4) {
        return Math.min(2, PRIZE_SHARES_BPS.length);
    }

    return PRIZE_SHARES_BPS.length;

}

/**
 * The shares actually used for a given number of placings,
 * renormalised so they sum to exactly 10,000 bps.
 *
 * Renormalising rather than truncating matters: paying 70/20 of
 * a pool and keeping 10% would strand that 10% in escrow.
 *
 * @param {number} placings
 * @returns {number[]} basis points, summing to BPS_TOTAL
 */
export function sharesFor(placings) {

    const count = Math.max(1, Math.min(
        placings, PRIZE_SHARES_BPS.length));

    const used = PRIZE_SHARES_BPS.slice(0, count);

    const total = used.reduce((a, b) => a + b, 0);

    if (total === BPS_TOTAL) {
        return used;
    }

    // Scale up, then give the rounding remainder to first place
    // so the shares sum to exactly BPS_TOTAL.
    const scaled = used.map(
        (bps) => Math.floor((bps * BPS_TOTAL) / total));

    const remainder =
        BPS_TOTAL - scaled.reduce((a, b) => a + b, 0);

    scaled[0] += remainder;

    return scaled;

}

/**
 * Splits a pool between placings.
 *
 * @param {number} poolUnits - total collected, smallest units
 * @param {number} placings - how many placings are paid
 * @returns {number[]} payouts, best first, summing to poolUnits
 */
export function splitPool(poolUnits, placings) {

    if (!Number.isInteger(poolUnits) || poolUnits < 0) {
        throw new Error(
            `Prize pool must be a non-negative integer, got ` +
            `${poolUnits}.`
        );
    }

    if (poolUnits === 0) {
        return new Array(Math.max(0, placings)).fill(0);
    }

    const shares = sharesFor(placings);

    // Floor every share, then hand the entire remainder to first
    // place. Deterministic, and it cannot lose a unit.
    const payouts = shares.map(
        (bps) => Math.floor((poolUnits * bps) / BPS_TOTAL));

    const distributed = payouts.reduce((a, b) => a + b, 0);

    payouts[0] += poolUnits - distributed;

    return payouts;

}

/**
 * Turns bracket standings into a payout schedule.
 *
 * Tied placings share their combined allocation equally, with
 * any remainder going to the lowest user id so the result is
 * deterministic rather than dependent on row order.
 *
 * @param {object} options
 * @param {number} options.poolUnits
 * @param {number} options.bracketSize
 * @param {Array<{playerId, placement}>} options.standings
 * @returns {{payouts: Array, poolUnits, distributedUnits}}
 */
export function distribute({
    poolUnits,
    bracketSize,
    standings = []
} = {}) {

    if (!Number.isInteger(poolUnits) || poolUnits < 0) {
        throw new Error(
            `Prize pool must be a non-negative integer, got ` +
            `${poolUnits}.`
        );
    }

    const placings = payablePlacings(bracketSize);

    const amounts = splitPool(poolUnits, placings);

    // Group by placement so ties share one allocation.
    const groups = new Map();

    for (const entry of standings) {

        if (!groups.has(entry.placement)) {
            groups.set(entry.placement, []);
        }

        groups.get(entry.placement).push(entry.playerId);

    }

    const ordered = [...groups.keys()].sort((a, b) => a - b);

    const payouts = [];

    let index = 0;

    for (const placement of ordered) {

        if (index >= amounts.length) {
            break;
        }

        // Deterministic order within a tie.
        const tied = [...groups.get(placement)].sort();

        // A tie spans as many placings as it has members, and
        // shares their combined allocation.
        const span = Math.min(tied.length, amounts.length - index);

        let allocation = 0;

        for (let i = 0; i < span; i += 1) {
            allocation += amounts[index + i];
        }

        const each = Math.floor(allocation / tied.length);

        let remainder = allocation - each * tied.length;

        for (const playerId of tied) {

            // The remainder goes to the earliest id, one unit at
            // a time - deterministic and never discarded.
            const extra = remainder > 0 ? 1 : 0;

            remainder -= extra;

            const amount = each + extra;

            if (amount > 0) {
                payouts.push({ playerId, placement, amount });
            }

        }

        index += span;

    }

    const distributedUnits = payouts.reduce(
        (sum, p) => sum + p.amount, 0);

    return { payouts, poolUnits, distributedUnits };

}

/**
 * The invariant, as a function, so callers can assert it before
 * writing anything to a wallet.
 *
 * @returns {boolean} true when nothing was created or destroyed
 */
export function isConserved(result) {

    return Boolean(result) &&
        result.distributedUnits === result.poolUnits;

}
