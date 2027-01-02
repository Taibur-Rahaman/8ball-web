// ============================================================
// MATCH INFO - what is at stake, said on the table (ARENA, 2026-12)
// ============================================================
//
// The Arena gameplay board carries a line and a pill above the
// table: "8X · ROUND 2 OF 3 · YOUR SHOT" and "Champion receives
// 72.00 USDT". This builds the static part of that from facts the
// SERVER stated, and nothing else:
//
//   1v1 table   the entry fee paidGame:started reported
//   bracket     the tournament's entry fee, size and bracket, and
//               this player's match, as TournamentSession fetched
//               them
//
// The amount is the same display figure the lobby shows as
// WINNER GETS (modePrizeUnits: the pot less the platform fee the
// server deducts at settlement). It is a label. Nothing reads it
// back, and the server settles from its own records.
//
// Pure: no DOM, no network. Anything missing returns null rather
// than a guess - a pill with a wrong number on a paid table is
// worse than no pill.

import { modePrizeUnits } from "../../match/StakeConfig.js";
import { formatUsdt } from "../../shared/money.js";

const positiveInt = (v) => {
    const n = Number(v);
    return Number.isInteger(n) && n > 0 ? n : null;
};

/**
 * @param {object} [options]
 * @param {number|null} [options.entryFeeUnits] - the 1v1 stake the
 *   server reported, in smallest units
 * @param {boolean} [options.free] - a challenge thrown for free: no
 *   amounts, and the rating stays as it is
 * @param {object|null} [options.session] - a TournamentSession whose
 *   own match this table is, or null for a 1v1 table
 * @returns {{tag: string, prizeLabel: string|null,
 *   prizeText: string|null}|null}
 */
export function matchInfoFor({
    entryFeeUnits = null, free = false, session = null
} = {}) {

    const tournament = session && session.tournament;

    if (tournament && session.myMatch) {

        const size = positiveInt(tournament.maxPlayers);
        const fee = positiveInt(tournament.entryFeeUnits);
        const round = positiveInt(session.myMatch.round);
        const rounds = positiveInt(session.bracket && session.bracket.rounds);

        let stage = null;

        if (round && rounds && round <= rounds) {
            stage = round === rounds ? "FINAL" : `ROUND ${round} OF ${rounds}`;
        } else if (round) {
            stage = `ROUND ${round}`;
        }

        const prize = size && fee ? modePrizeUnits(fee, size) : 0;

        return {
            tag: [size ? `${size}X` : "KNOCKOUT", stage].filter(Boolean).join(" · "),
            prizeLabel: prize > 0 ? "Champion receives" : null,
            prizeText: prize > 0 ? formatUsdt(prize) : null,
            entryText: formatUsdt(fee, { fixed2: true }),
            opponentGetsText: null
        };

    }

    if (free) {
        return {
            tag: "FREE MATCH",
            prizeLabel: null,
            prizeText: null,
            rated: false
        };
    }

    const fee = positiveInt(entryFeeUnits);

    if (!fee) {
        return null;
    }

    const prize = modePrizeUnits(fee, 2);

    return {
        tag: "2X MATCH",
        prizeLabel: prize > 0 ? "Winner gets" : null,
        prizeText: prize > 0 ? formatUsdt(prize) : null,
        entryText: formatUsdt(fee, { fixed2: true }),
        opponentGetsText: prize > 0
                ? formatUsdt(prize, { fixed2: true }) : null
    };

}
