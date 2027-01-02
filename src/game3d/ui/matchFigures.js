// What a match did to the player's balance, and the venue it was played in.
//
// One place for both lists that show it: the last matches on the profile and
// the Match history page. They used to count on their own, and the same win
// read "+1.8 USDT" on one and "+0.80" on the other.

import { STAKE_TIERS, getDisplayFeeBps } from "../../match/StakeConfig.js";

const titled = (tier) => tier
    ? tier.name.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())
    : "";

/**
 * Design row venue (artboard 96): the venue whose entry fee
 * the match was played at, exact match only, never a guessed
 * room. Title case as the design reads.
 */
export function venueNameForEntry(entryFeeUnits) {
    return titled(STAKE_TIERS.find(
        (t) => t.entryFeeUnits === entryFeeUnits));
}

/**
 * Where a match was played: at the table picked for it (a challenge),
 * else at the one its entry fee names.
 */
export function venueNameOf(match) {
    return titled(STAKE_TIERS.find((t) => t.id === match?.venueId)) ||
        venueNameForEntry(match?.entryFeeUnits);
}

/**
 * The fee the display figures are worked out at, in units:
 * the server-configured display fee (10% by default, the
 * design's figure), never a hard-coded rate settlement may
 * no longer charge.
 */
export function historyFeeUnits(potUnits) {
    return Number.isFinite(potUnits)
        ? Math.floor(potUnits * getDisplayFeeBps() / 10000)
        : null;
}

/**
 * Design row amount (FinalHistoryP): the NET result on the
 * match - "+0.80" for a win at a 1.00 entry (prize 1.80
 * less the entry already paid), "−2.00" for a loss at
 * a 2.00 entry, "0.00" void. Null when the figures are not
 * known.
 */
export function historyAmountUnits(match) {
    if (!match) return null;
    if (match.void === true) return 0;
    if (match.won === true) {
        return Number.isFinite(match.potUnits) &&
                Number.isFinite(match.entryFeeUnits)
            ? match.potUnits - historyFeeUnits(match.potUnits) -
                match.entryFeeUnits
            : null;
    }
    return Number.isFinite(match.entryFeeUnits)
        ? -match.entryFeeUnits : null;
}

/** "+0.80", "−2.00", "0.00"; a dash when it is not known. */
export function netText(units) {
    if (!Number.isFinite(units)) return "—";
    const abs = Math.abs(Math.trunc(units));
    const cents = String(abs % 1_000_000).padStart(6, "0").replace(/0+$/, "");
    return (units < 0 ? "−" : units > 0 ? "+" : "") +
        `${Math.floor(abs / 1_000_000)}.${cents.padEnd(2, "0")}`;
}
