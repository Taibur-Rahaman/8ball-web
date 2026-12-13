// ============================================================
// CHALLENGE RULES - pure, no I/O, no database
// ============================================================
//
// The server-side rules for Clash-of-Clans-style challenges
// (professional-features-plan.md §3, §5 P2-P4). Every number a
// challenge is built from lives here, so the service, the
// routes and the tests all read the same rule instead of each
// restating it.
//
// ---- MONEY ----
// Smallest units, integer only. 1 USDT = 1,000,000 units, the
// same convention as the rest of the codebase. Never a float.
//
// ---- THE 10% FEE ----
// Winner takes the pot minus the platform fee: PLATFORM_FEE_BPS
// is 1000 (10%), shared with 1v1 and tournaments
// (shared/constants/PlatformFee.js, decided 2026-12-06). The
// fee is computed ONCE, server-side, rounded DOWN.
//
// ---- ENTRY FEES ARE WHOLE USDT, NOT VENUE STAKES ----
// Deliberate divergence from server/config/stakes.js: the 1v1
// venue allowlist is powers of two (1, 2, 4, 8, ...), which
// cannot express tier bands (Bronze 1-5, Silver 6-20). A
// challenge fee is any whole-USDT amount inside its tier's
// range, validated by isAllowedChallengeFee() below. Open
// decision (§14): whether to cap challenge fees lower at first.
//
// ---- PLAYER TIER FROM RATING (v1 ASSUMPTION) ----
// There is no stored tier column; a player's tier is derived
// from their rating, base 1000. The cutoffs below are a v1
// choice, not a recorded owner decision - if Sir picks
// different cutoffs, change ONLY tierForRating() here and the
// lock follows everywhere.
//
// ---- TIER LOCK ----
// A player may throw/join a challenge in their own tier band
// or one band up, never two up and never down-farming a lower
// band as a higher-tier player... precisely: the CHALLENGE's
// tier (from its entry fee) may be at most one band above the
// PLAYER's tier. A Diamond player may still join a Bronze
// challenge - the lock stops beginners being farmed by players
// far above them, not the reverse. Practice (0 USDT) is exempt.

import { UNITS_PER_USDT } from "../shared/money.js";
import {
    PLATFORM_FEE_BPS,
    platformFeeUnits,
    netPoolUnits
} from "../../shared/constants/PlatformFee.js";
import { createBracket } from "../tournament/TournamentBracket.js";

export { PLATFORM_FEE_BPS, platformFeeUnits, netPoolUnits };

// ---- categories ----

/** v1 categories (plan §3). */
export const CATEGORIES = Object.freeze({
    DUEL: "DUEL",
    BRACKET: "BRACKET",
    KING: "KING",
    PRACTICE: "PRACTICE"
});

/**
 * Slots per category. BRACKET is 4 or 8 (chosen at create);
 * DUEL, KING and PRACTICE are always 2 seats at a time - KING
 * re-opens for the next challenger after each match instead of
 * growing a slot count.
 */
export const CATEGORY_SLOTS = Object.freeze({
    DUEL: 2,
    BRACKET: null, // 4 or 8, chosen at create
    KING: 2,
    PRACTICE: 2
});

export const BRACKET_SIZES = Object.freeze([4, 8]);

/** Minimum players seated before the creator may press Start. */
export function minPlayersToStart(category, size) {
    if (category === CATEGORIES.BRACKET) return size;
    return 2;
}

// ---- tiers ----

/** Entry-fee bands in whole USDT (plan §3). */
export const TIERS = Object.freeze({
    BRONZE: Object.freeze({ id: "BRONZE", minUsdt: 1, maxUsdt: 5 }),
    SILVER: Object.freeze({ id: "SILVER", minUsdt: 6, maxUsdt: 20 }),
    GOLD: Object.freeze({ id: "GOLD", minUsdt: 21, maxUsdt: 100 }),
    DIAMOND: Object.freeze({ id: "DIAMOND", minUsdt: 101, maxUsdt: null })
});

/** Tier order, lowest first. Index is what the lock compares. */
export const TIER_ORDER = Object.freeze(
    ["BRONZE", "SILVER", "GOLD", "DIAMOND"]);

export function tierIndex(tierId) {
    return TIER_ORDER.indexOf(tierId);
}

/**
 * The tier an entry fee belongs to. 0 USDT is the Practice
 * tier (no tier, no lock). Anything else outside every band
 * (non-whole USDT, above the venue ceiling) is null: not a
 * tier, not payable.
 */
export function tierForEntryFeeUnits(entryFeeUnits) {

    if (!Number.isInteger(entryFeeUnits) || entryFeeUnits < 0) {
        return null;
    }

    if (entryFeeUnits === 0) {
        return "PRACTICE";
    }

    // Whole USDT only: a fractional fee is a rounding error in
    // somebody's balance, not a price.
    if (entryFeeUnits % UNITS_PER_USDT !== 0) {
        return null;
    }

    const usdt = entryFeeUnits / UNITS_PER_USDT;

    for (const tierId of TIER_ORDER) {

        const tier = TIERS[tierId];

        if (
            usdt >= tier.minUsdt &&
            (tier.maxUsdt === null || usdt <= tier.maxUsdt)
        ) {
            return tierId;
        }

    }

    return null;

}

/**
 * A player's tier from their rating. Base rating is 1000, so
 * every new player starts Bronze. v1 cutoffs - see the header.
 */
export function tierForRating(rating) {

    if (!Number.isFinite(rating)) {
        return "BRONZE";
    }

    if (rating >= 1900) return "DIAMOND";
    if (rating >= 1500) return "GOLD";
    if (rating >= 1200) return "SILVER";
    return "BRONZE";

}

/**
 * The tier lock (plan §3): the challenge's tier may be at most
 * one band above the player's tier. Practice is exempt - a
 * 0 USDT challenge has no tier to lock against.
 *
 * @returns {boolean}
 */
export function tierLockAllows(playerRating, entryFeeUnits) {

    const challengeTier = tierForEntryFeeUnits(entryFeeUnits);

    if (challengeTier === null) {
        return false;
    }

    if (challengeTier === "PRACTICE") {
        return true;
    }

    const playerTier = tierForRating(playerRating);

    return tierIndex(challengeTier) <= tierIndex(playerTier) + 1;

}

/**
 * Whether an entry fee is payable at all for a category:
 * whole USDT inside a tier band, or exactly 0 for Practice.
 * A DUEL/BRACKET/KING challenge at 0 USDT is refused - free
 * play is the Practice category, not a free paid category.
 */
export function isAllowedChallengeFee(category, entryFeeUnits) {

    if (!Object.values(CATEGORIES).includes(category)) {
        return false;
    }

    if (category === CATEGORIES.PRACTICE) {
        return entryFeeUnits === 0;
    }

    const tier = tierForEntryFeeUnits(entryFeeUnits);

    return tier !== null && tier !== "PRACTICE";

}

// ---- limits ----

/** Max open (unfilled, unstarted) challenges per player (§2). */
export const MAX_OPEN_CHALLENGES_PER_PLAYER = 3;

/** Unfilled challenge lifetime: 10 minutes, then auto-refund. */
export const CHALLENGE_EXPIRY_MS = 10 * 60_000;

/** No-show window once a table is ready: 120 seconds - the same
 * player-facing rejoin window as the mid-match disconnect grace
 * (co-founder decision 2026-12-13 #4: both timers to 120s). */
export const NO_SHOW_MS = 120_000;

/** Highest entry fee a challenge may carry (venue ceiling). */
export const MAX_ENTRY_FEE_USDT = 32768;

// ---- pot maths ----

/** Gross pot: every seated player's fee, integer units. */
export function grossPotUnits(entryFeeUnits, playerCount) {
    return entryFeeUnits * playerCount;
}

/**
 * What the winner of a settled challenge is paid: the pot
 * minus the 10% platform fee. Practice pays 0 - there is no
 * pot to split.
 */
export function winnerPayoutUnits(entryFeeUnits, playerCount,
    feeBps = PLATFORM_FEE_BPS) {
    // feeBps is the backend-configured platform fee (co-founder
    // decision #6), read at settlement time by ChallengeService;
    // the default is the decided 10% (1000 bps).
    return netPoolUnits(
        grossPotUnits(entryFeeUnits, playerCount), feeBps);
}

/**
 * King of the Table streak bonus (plan §3).
 *
 * Money cannot be created, so the bonus is NOT new money: it
 * is the platform fee of THIS match, returned to a champion
 * who has now won 2+ in a row. A streaking champion therefore
 * takes the FULL pot (net + fee); a first-time winner takes
 * the net pot and the house keeps the fee. Streak 0/1 pays no
 * bonus.
 */
export function kingStreakBonusUnits(entryFeeUnits, streak,
    feeBps = PLATFORM_FEE_BPS) {

    if (!Number.isInteger(streak) || streak < 2) {
        return 0;
    }

    // Two seats at the table: the pot is 2 x the entry fee.
    return platformFeeUnits(grossPotUnits(entryFeeUnits, 2), feeBps);

}

/** What a King champion is paid after a win on this streak. */
export function kingPayoutUnits(entryFeeUnits, streak,
    feeBps = PLATFORM_FEE_BPS) {
    return winnerPayoutUnits(entryFeeUnits, 2, feeBps) +
        kingStreakBonusUnits(entryFeeUnits, streak, feeBps);
}

// ---- expiry / no-show ----

/** True when an OPEN challenge has run out its join window. */
export function isExpired(challenge, nowMs = Date.now()) {

    if (!challenge || challenge.status !== "OPEN") {
        return false;
    }

    return nowMs >= new Date(challenge.expiresAt).getTime();

}

/** True when the table-ready window has closed. */
export function noShowDeadlinePassed(challenge, nowMs = Date.now()) {

    if (!challenge || challenge.status !== "IN_PROGRESS") {
        return false;
    }

    if (!challenge.tableReadyAt) {
        return false;
    }

    return nowMs >=
        new Date(challenge.tableReadyAt).getTime() + NO_SHOW_MS;

}

/**
 * No-show outcome for a table whose window has closed.
 * Pure: given the seated ids and the ids that entered the
 * table, who forfeits and who is left standing.
 *
 *   1v1: the one who entered wins; if neither entered, both
 *   forfeit and the pot is refunded (a void, not a win).
 *   Bracket round: handled by the caller via seedBracket /
 *   advance - this helper only names the forfeiters.
 *
 * @returns {{ forfeiters: string[], entered: string[] }}
 */
export function noShowOutcome(playerIds, enteredIds) {

    const enteredSet = new Set(enteredIds || []);
    const entered = playerIds.filter((id) => enteredSet.has(id));
    const forfeiters = playerIds.filter((id) => !enteredSet.has(id));

    return { forfeiters, entered };

}

// ---- bracket seeding ----

/**
 * Seeds a Bracket Cup from join order: the order IS the
 * seeding (registration order first, rating later - the same
 * policy TournamentBracket documents). Reuses the existing
 * bracket engine, so a challenge bracket and a tournament
 * bracket cannot disagree about seeding.
 */
export function seedBracket(playerIds, size) {
    return createBracket(playerIds, { size });
}
