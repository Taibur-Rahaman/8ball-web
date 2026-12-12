// ============================================================
// RANK LADDER
// ============================================================
//
// Turns a rating into a rank badge, and says how far it is to
// the next one.
//
// ---- why the thresholds changed ----
// This file previously held five ranks (Bronze <1000, Silver
// <1500, Gold <2000, Diamond <2500, Master). Those were part of
// a pre-alpha stub that was never imported by anything, never
// shipped, and never assigned to a player - there is no data to
// preserve and nobody holds a rank under them. The eight-tier
// ladder below is the product ladder, and its bands are 200
// points wide so a promotion is a legible, reachable goal
// rather than a five-hundred-point grind.
//
// ---- classification only ----
// Nothing here decides a rating; EloSystem does that. Nothing
// here touches money, matchmaking or matchmaking eligibility -
// a rank is a badge, and players are still paired by stake.

import { STARTING_RATING, RATING_FLOOR } from "./EloSystem.js";

/**
 * The ladder, lowest first.
 *
 * `min` is inclusive. The lowest band starts at the rating floor
 * so no legal rating can fall outside the ladder, and the top
 * band is open-ended.
 */
export const RANKS = Object.freeze([
    Object.freeze({
        id: "bronze", name: "BRONZE", min: 0, tone: "#a97142"
    }),
    Object.freeze({
        id: "silver", name: "SILVER", min: 1000, tone: "#b8c0c8"
    }),
    Object.freeze({
        id: "gold", name: "GOLD", min: 1200, tone: "#e9c877"
    }),
    Object.freeze({
        id: "platinum", name: "PLATINUM", min: 1400, tone: "#9fe6d8"
    }),
    Object.freeze({
        id: "diamond", name: "DIAMOND", min: 1600, tone: "#8fd0ff"
    }),
    Object.freeze({
        id: "master", name: "MASTER", min: 1800, tone: "#c79bff"
    }),
    Object.freeze({
        id: "grandmaster", name: "GRANDMASTER", min: 2000,
        tone: "#ff9c6e"
    }),
    Object.freeze({
        id: "champion", name: "CHAMPION", min: 2200, tone: "#ffd84d"
    })
]);

export default class RankManager {

    /**
     * The rank a rating sits in.
     *
     * @param {number} rating
     * @returns {object} a RANKS entry - always, never null.
     */
    static rankFor(rating) {

        const r = Number.isFinite(Number(rating))
            ? Number(rating)
            : STARTING_RATING;

        let found = RANKS[0];

        for (const rank of RANKS) {
            if (r >= rank.min) {
                found = rank;
            }
        }

        return found;

    }

    /**
     * The original API, preserved: the rank's display name.
     *
     * @param {number} score
     * @returns {string}
     */
    static getRank(score) {
        return RankManager.rankFor(score).name;
    }

    /**
     * The rank above, or null at the top of the ladder.
     *
     * @param {number} rating
     * @returns {object|null}
     */
    static nextRank(rating) {

        const current = RankManager.rankFor(rating);

        const index = RANKS.indexOf(current);

        return index >= 0 && index < RANKS.length - 1
            ? RANKS[index + 1]
            : null;

    }

    /**
     * Everything the profile's rank bar needs, in one read.
     *
     * `progress` is 0..1 through the CURRENT band. At the top of
     * the ladder there is no next band, so progress is 1 and
     * `next` is null - the bar reads full rather than empty,
     * which is the honest way to render "there is nothing above
     * this".
     *
     * @param {number} rating
     */
    static describe(rating) {

        const value = Number.isFinite(Number(rating))
            ? Math.max(RATING_FLOOR, Math.round(Number(rating)))
            : STARTING_RATING;

        const rank = RankManager.rankFor(value);
        const next = RankManager.nextRank(value);

        if (!next) {

            return {
                rating: value,
                rank,
                next: null,
                progress: 1,
                pointsToNext: 0,
                bandMin: rank.min,
                bandMax: null
            };

        }

        const span = next.min - rank.min;
        const into = value - rank.min;

        return {
            rating: value,
            rank,
            next,
            progress: span > 0
                ? Math.min(1, Math.max(0, into / span))
                : 0,
            pointsToNext: Math.max(0, next.min - value),
            bandMin: rank.min,
            bandMax: next.min
        };

    }

}
