// ============================================================
// THE RESULT OF A CHALLENGE, IN WORDS
// ============================================================
//
// A challenge's match ends like a 1v1, with three differences that the
// result card has to know: its table was picked, it may be free, and a
// bracket or a King run goes on after it.
//
// Pure: no DOM, no network. Everything comes from the server's result.

import { STAKE_TIERS } from "../../match/StakeConfig.js";
import { formatUsdt } from "../../shared/money.js";

const KIND = { BRACKET: "Bracket", KING: "King" };

/** The green button, and the line under it. */
function nextStep({ category, status }, won, entryUnits) {

    if (status === "COMPLETED") {
        return {
            label: "REMATCH",
            line: "Sends the same challenge again: same table, same entry."
        };
    }

    if (category === "KING") {
        return {
            label: "GO TO CHALLENGES",
            line: !won
                ? "The winner keeps the table. Challenge them for it there."
                : entryUnits > 0
                    ? "You keep the table. Your entry is held again for the next player."
                    : "You keep the table."
        };
    }

    return {
        label: "GO TO CHALLENGES",
        line: won ? "Your next table opens there." : "You can follow the bracket there."
    };

}

/**
 * @param {object} payload - the settled pool:gameOver
 * @param {boolean} won
 * @returns {{table: string, fee: string, quiet: string[]|null,
 *   lossLine: string|null, next: {label: string, line: string}}|null}
 *   null for every match that wasn't a challenge's. `quiet` is a title and
 *   a line for a result without amounts: a free match, or a bracket table
 *   won before the final.
 */
export function challengeResult(payload, won) {

    const challenge = payload && payload.challenge;

    if (!challenge) {
        return null;
    }

    const entry = payload.winnerStake;
    const venue = STAKE_TIERS.find((tier) => tier.id === challenge.venueId);
    const inBracket = challenge.category === "BRACKET" && challenge.status !== "COMPLETED";

    return {
        table: [venue && venue.name, KIND[challenge.category] || "Challenge"]
            .filter(Boolean).join(" · "),
        fee: entry > 0 ? formatUsdt(entry, { group: true }) : entry === 0 ? "FREE" : "",
        quiet: entry === 0
            ? ["FREE MATCH", "Nothing was held, so nothing is paid."]
            : inBracket && won
                ? ["THROUGH TO THE NEXT ROUND", "Your entry stays in the pot for the champion."]
                : null,
        lossLine: inBracket
            ? "Your entry stays in the pot for the champion. It isn't returned."
            : null,
        next: nextStep(challenge, won, entry)
    };

}
