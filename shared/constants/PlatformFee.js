// ============================================================
// PLATFORM FEE - 10% of every settled pot
// ============================================================
//
// Decided 2026-12-06 (Javed): the platform keeps 10% of the pot
// in 1v1 and in tournaments. The winner of a 1v1 at 10.00 USDT
// each therefore receives 18.00 USDT, and an 8-player 10.00 USDT
// cup pays its placings out of 72.00 USDT.
//
// The fee is computed ONCE, server-side, in integer units, and
// rounded DOWN so the players never lose a unit to rounding: the
// remainder stays with the players, not the house.

export const PLATFORM_FEE_BPS = 1000;

export const BPS_DIVISOR = 10_000;

/** Integer fee on a pot of `grossUnits`. */
export function platformFeeUnits(grossUnits, bps = PLATFORM_FEE_BPS) {
    if (!Number.isInteger(grossUnits) || grossUnits <= 0) {
        return 0;
    }
    return Math.floor((grossUnits * bps) / BPS_DIVISOR);
}

/** What the players share after the fee. */
export function netPoolUnits(grossUnits, bps = PLATFORM_FEE_BPS) {
    if (!Number.isInteger(grossUnits) || grossUnits <= 0) {
        return 0;
    }
    return grossUnits - platformFeeUnits(grossUnits, bps);
}
