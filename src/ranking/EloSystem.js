// ============================================================
// ELO RATING
// ============================================================
//
// Competitive rating, and nothing else.
//
// ---- ELO IS NOT AFFECTED BY MONEY ----
// The stake a match was played for is deliberately absent from
// every function here. A 50 USDT win and a 2 USDT win move the
// rating by exactly the same amount, because rating measures how
// well you play, not how much you risked. Progression rewards
// for higher stakes live in XpSystem, which is a separate axis
// on purpose - see the note there.
//
// ---- server authority ----
// These are pure functions with no I/O. The SERVER calls them
// inside the settlement transaction; the client imports the same
// module only to predict and display a change it has already
// been told about. A client that calls exchange() and posts the
// answer changes nothing - no endpoint accepts a rating.
//
// The K-factor and the 400-point logistic scale are the standard
// Elo constants and were already in use here; they are kept.

/** Rating everyone starts on. Matches the users.rating default. */
export const STARTING_RATING = 1000;

/**
 * Maximum swing per match.
 *
 * 32 is the classic club value: responsive enough that a new
 * player reaches their true level in a few dozen games, small
 * enough that one bad night does not erase a season.
 */
export const K_FACTOR = 32;

/**
 * Nobody is driven below this.
 *
 * Without a floor a losing streak can drive a rating arbitrarily
 * negative, which produces absurd expected scores and a ladder
 * position no amount of winning recovers from in reasonable
 * time. A floor is kinder and keeps the maths well-behaved.
 */
export const RATING_FLOOR = 100;

export default class EloSystem {

    /**
     * Probability that `playerA` beats `playerB`.
     *
     * @param {number} playerA - rating
     * @param {number} playerB - rating
     * @returns {number} 0..1
     */
    static expected(playerA, playerB) {

        return 1 / (
            1 + Math.pow(10, (playerB - playerA) / 400)
        );

    }

    /**
     * The original single-sided helper, preserved.
     *
     * @param {number} playerA - rating before
     * @param {number} playerB - opponent rating
     * @param {boolean} won
     * @returns {number} playerA's rating after
     */
    static calculate(playerA, playerB, won) {

        const score = won ? 1 : 0;

        return Math.max(
            RATING_FLOOR,
            Math.round(
                playerA +
                K_FACTOR * (score - EloSystem.expected(playerA, playerB))
            )
        );

    }

    /**
     * Both sides of one result, computed together.
     *
     * Returned as deltas as well as absolutes because the result
     * screen and the match history both show the CHANGE, and
     * recomputing it by subtraction at three call sites is how
     * they end up disagreeing.
     *
     * Both players are evaluated against the ratings they held
     * BEFORE the match - never sequentially - or the order the
     * two rows are updated in would change the outcome.
     *
     * @param {number} winnerRating - before the match
     * @param {number} loserRating - before the match
     * @returns {{winner: object, loser: object}}
     */
    static exchange(winnerRating, loserRating) {

        const w = EloSystem._sanitise(winnerRating);
        const l = EloSystem._sanitise(loserRating);

        const winnerAfter = EloSystem.calculate(w, l, true);
        const loserAfter = EloSystem.calculate(l, w, false);

        return {
            winner: {
                before: w,
                after: winnerAfter,
                delta: winnerAfter - w
            },
            loser: {
                before: l,
                after: loserAfter,
                delta: loserAfter - l
            }
        };

    }

    /**
     * A rating read from a database column or a payload may be
     * null, a string, or missing. Coerce to something the maths
     * can survive rather than propagating NaN into a stored
     * rating.
     */
    static _sanitise(rating) {

        const n = Number(rating);

        if (!Number.isFinite(n)) {
            return STARTING_RATING;
        }

        return Math.max(RATING_FLOOR, Math.round(n));

    }

}
