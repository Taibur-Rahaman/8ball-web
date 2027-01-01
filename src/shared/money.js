// ============================================================
// MONEY FORMATTING
// ============================================================
//
// Every monetary value in this project is an INTEGER number of
// smallest units. 1 USDT = 1,000,000. The database stores BIGINT
// end to end (wallets, escrows, matches, ledger), the server
// validates integers only, and nothing anywhere does float
// arithmetic on money.
//
// This module exists solely to turn those integers into strings
// for display. It performs no arithmetic that could lose
// precision: the split is integer division and remainder, never
// a divide-and-round.
//
// If you find yourself wanting a helper here that ADDS or
// SUBTRACTS money, stop - that belongs on the server.

export const UNITS_PER_USDT = 1_000_000;

const DECIMALS = 6;

/**
 * Formats smallest units as a USDT string.
 *
 * @param {number} units - integer, may be negative.
 * @param {object} [options]
 * @param {boolean} [options.sign] - force a leading + on
 *   positive values, for gain/loss lines.
 * @param {boolean} [options.group] - thousands separators in the
 *   whole part, "32,768 USDT", for amounts a player only reads (the
 *   lobby's venues run to 32,768 USDT). Off by default on purpose:
 *   LimitsView reads its own formatted amount back with Number(),
 *   which a comma would turn into NaN.
 * @returns {string} e.g. "2 USDT", "-2 USDT", "+2.5 USDT"
 */
export function formatUsdt(units, options = {}) {

    if (!Number.isFinite(units)) {
        return "—";
    }

    const negative = units < 0;

    // Integer maths only. Math.abs first so the remainder is
    // never negative and the two halves cannot disagree in sign.
    const abs = Math.abs(Math.trunc(units));

    const whole = Math.floor(abs / UNITS_PER_USDT);
    const fraction = abs % UNITS_PER_USDT;

    let text = options.group
        ? String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ",")
        : String(whole);

    if (options.fixed2) {
        // Step353 batch3: design money rows read two decimals
        // (1.80 / 12.40 USDT). Opt-in only - the default trim
        // above is load-bearing for read-back callers. Integer
        // maths: hundredths truncate, never round money up.
        text += "." + String(Math.floor(fraction / 10_000))
            .padStart(2, "0");
    } else if (fraction > 0) {

        // Pad to the full precision, then drop trailing zeros -
        // 2500000 reads as "2.5", not "2.500000".
        const padded = String(fraction)
            .padStart(DECIMALS, "0")
            .replace(/0+$/, "");

        text += "." + padded;

    }

    const prefix = negative
        ? "-"
        : (options.sign ? "+" : "");

    return `${prefix}${text} USDT`;

}

/**
 * The winner's NET gain: what they walk away with beyond the
 * stake they had already put in.
 *
 * Kept here so the distinction is written down once. totalPot is
 * the GROSS credit to the winner's balance and includes their own
 * returned stake, so showing it as "profit" overstates the win by
 * exactly the stake. Both numbers are shown in the UI, labelled.
 *
 * @param {number} totalPot
 * @param {number} ownStake
 * @returns {number} smallest units
 */
export function netGain(totalPot, ownStake) {

    if (!Number.isFinite(totalPot) || !Number.isFinite(ownStake)) {
        return NaN;
    }

    return Math.trunc(totalPot) - Math.trunc(ownStake);

}

/**
 * Display-only purchase figures for a confirm sheet: how
 * much more is needed (0 when the balance covers the
 * price) and the balance after buying. The server still
 * decides the purchase; this only labels the sheet.
 * Step506 defect7: insufficient balance must show the
 * shortfall instead of an "after buying 0.00" clamp.
 */
export function purchaseDisplayUnits(priceUnits, balanceUnits) {
    if (!Number.isSafeInteger(priceUnits) ||
            !Number.isSafeInteger(balanceUnits)) {
        return { shortfallUnits: 0, afterUnits: null };
    }
    return {
        shortfallUnits: Math.max(0, priceUnits - balanceUnits),
        afterUnits: balanceUnits - priceUnits
    };
}
