// ============================================================
// WHICH TABLE A CHALLENGE IS PLAYED AT (2 Jan 2027)
// ============================================================
//
// Pure, no I/O. The pages and the server read the same rule.
//
// The owner asked for venue selection in Challenge, the way 1v1 has
// it. So a venue means the same thing in both modes:
//
//   for USDT   the venue sets the entry. London is 1 USDT, Sydney
//              2, Lisbon 4 ... Manhattan 32,768 (StakeConfig.js).
//              A challenge can't name one venue and cost another.
//   free       every table is open, and nothing is held.
//
// The venue is a look. No rule, no shot and no payout reads it: what
// a challenge costs is its entry_fee, checked by ChallengeRules.js
// and locked by ChallengeService.js exactly as before.
//
// Older challenges, and apps that don't send a venue yet, have none
// stored. They're shown at the table their entry buys: 5 USDT is
// played at Lisbon's (4), 100 at Toronto's (64), a free one at
// London's, where every challenge used to be played.

import { STAKE_TIERS, findStake } from "../match/StakeConfig.js";

/** One of the sixteen venues? */
export function isVenueId(id) {
    return findStake(id) !== null;
}

/**
 * May a challenge with this entry be played at this venue? A free one
 * at any, one for USDT only at the venue that costs this much.
 */
export function venueFitsEntry(venueId, entryFeeUnits) {

    const venue = findStake(venueId);

    return venue !== null &&
        (entryFeeUnits === 0 || venue.entryFeeUnits === entryFeeUnits);

}

/** The table an entry buys: the dearest venue that isn't above it. */
export function venueForEntry(entryFeeUnits) {
    return STAKE_TIERS.reduce((best, tier) =>
        tier.entryFeeUnits <= entryFeeUnits ? tier : best, STAKE_TIERS[0]);
}

/** The table of one challenge: the one that was picked, else the one its entry buys. */
export function venueOfChallenge(challenge) {
    return findStake(challenge?.venueId) || venueForEntry(challenge?.entryFeeUnits);
}

/** "TOKYO LANTERN HALL" the way a sentence has it: "Tokyo Lantern Hall". */
export function venueTitle(venue) {
    return String(venue?.name || "").split(" ").filter(Boolean)
        .map((word) => word === "OF" ? "of" : word[0] + word.slice(1).toLowerCase())
        .join(" ");
}

/** The same in two parts: { city: "Tokyo", room: "Lantern Hall" }. */
export function venueWords(venue) {

    const words = venueTitle(venue).split(" ");
    const cityFirst = venue?.id === "las-vegas" ? 2 : 1;

    // "Downtown London" is the one that names its room first
    return venue?.id === "london"
        ? { city: words[1], room: words[0] }
        : { city: words.slice(0, cityFirst).join(" "), room: words.slice(cityFirst).join(" ") };

}
