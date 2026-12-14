// ============================================================
// BEST-SHOT PRIZE FOR THE LOSER (2026-12-12, plan §12)
// ============================================================
//
// If a player loses — especially a big-amount loss — but played
// one genuinely best shot, they get a TEMPORARY SKIN for that
// shot, with a short clip reference and the message "you played
// such a great shot". Consolation, not a refund: the prize stays
// small vs the loss (a 3-day skin; the stake is never returned).
//
// ---- GENUINELY GOOD, NOT ONE LUCKY POT ----
// A shot is rated by difficulty, never by luck alone:
//   * long pot (cue ball far from the object ball, object ball
//     far from the pocket) and thin cut (small cut angle margin)
//   * multi-ball (two or more potted on one shot)
//   * a safety that turned the table (foul-free safety after
//     which the shooter kept the table / the opponent was snookered)
// The prize needs BOTH: one shot at or above BEST_SHOT.MIN_SCORE
// in the lost match, AND supporting good shots in at least
// MIN_SUPPORTING_MATCHES of the last LOOKBACK_MATCHES matches.
// A single lucky pot in an otherwise poor run wins nothing.
//
// ---- CLIP ----
// The prize stores the match id + shot number; the rendered
// clip is the deterministic frame spec BestShotClip builds
// from the recorded shot, fetched from the clip path in the
// reference (GET /api/replays/:matchId/clip/:shotNumber) and
// played by ReplaysView. No video file is encoded — see
// BestShotClip's header for the honest fidelity limits.

import { BEST_SHOT } from "../config/rewards.js";
import TemporarySkinService from "./TemporarySkinService.js";

// The ONE shot-stats feed (cross-workstream issue 7): the
// stored raw records in match_shot_records are rated through
// the same derivation as live match shots, so a prior match's
// "good shot" means the same thing as this match's.
import { summarizeMatchShots } from "./ShotStatsFeed.js";
import { clipReference } from "./BestShotClip.js";

export const BEST_SHOT_ERROR = Object.freeze({
    NOT_ELIGIBLE: "NOT_ELIGIBLE",
    UNAUTHENTICATED: "UNAUTHENTICATED"
});

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Rates one shot 0-100 by difficulty. Pure.
 *
 * @param {object} shot - { distance, cutAngleDeg, pottedCount,
 *   safety, turnedTable, foul, scratch }
 *   distance: cue-ball to object-ball to pocket, table lengths
 *     (0-2, longer = harder); cutAngleDeg: 0 = straight, 90 = thinnest;
 *   safety: the shot was played as a safety; turnedTable: the
 *     safety left the opponent snookered / in trouble.
 */
export function rateShot(shot = {}) {

    if (shot.foul || shot.scratch) {
        return 0;
    }

    const distance = Math.min(2, Math.max(0, Number(shot.distance) || 0));
    const cut = Math.min(90, Math.max(0, Number(shot.cutAngleDeg) || 0));
    const potted = Math.min(3, Math.max(0, Number(shot.pottedCount) || 0));

    // Long pot: distance is worth up to 35; thin cut up to 35.
    let score = (distance / 2) * 35 + (cut / 90) * 35;

    // Multi-ball: a second ball potted on the same shot is rare.
    if (potted >= 2) {
        score += 15 + Math.min(10, (potted - 2) * 10);
    } else if (potted === 1) {
        score += 5;
    }

    // A safety that turned the table is a genuinely good shot even
    // though nothing was potted.
    if (shot.safety && shot.turnedTable) {
        score += 25;
    } else if (shot.safety) {
        score += 5;
    }

    return Math.min(100, Math.round(score));

}

/** The best-rated shot in a list, or null. Pure. */
export function bestShotIn(shots = []) {

    let best = null;

    for (const shot of shots) {
        const score = rateShot(shot);
        if (!best || score > best.score) {
            best = { ...shot, score };
        }
    }

    return best;

}

/**
 * Is this loser eligible for the prize? Pure.
 *
 * @param {object} args - { lost, stakeLostUnits, matchShots,
 *   priorMatches } — matchShots: the loser's shots in the lost
 *   match; priorMatches: arrays of the loser's shots in each of
 *   the previous matches (best first / any order).
 */
export function isEligible({ lost, stakeLostUnits, matchShots = [], priorMatches = [] } = {}) {

    if (!lost) {
        return { eligible: false, reason: "NOT_A_LOSS" };
    }

    if (!Number.isSafeInteger(stakeLostUnits) ||
        stakeLostUnits < BEST_SHOT.MIN_LOSS_UNITS) {
        return { eligible: false, reason: "LOSS_TOO_SMALL" };
    }

    const best = bestShotIn(matchShots);

    if (!best || best.score < BEST_SHOT.MIN_SCORE) {
        return { eligible: false, reason: "NO_GREAT_SHOT", bestScore: best ? best.score : 0 };
    }

    // Supporting evidence over a few matches, not one lucky pot:
    // at least MIN_SUPPORTING_MATCHES prior matches must each
    // contain a shot at or above SUPPORT_MIN_SCORE.
    const supporting = priorMatches.filter((shots) => {
        const top = bestShotIn(shots);
        return top && top.score >= BEST_SHOT.SUPPORT_MIN_SCORE;
    }).length;

    if (supporting < BEST_SHOT.MIN_SUPPORTING_MATCHES) {
        return {
            eligible: false,
            reason: "NO_CONSISTENT_EVIDENCE",
            bestScore: best.score,
            supporting
        };
    }

    return { eligible: true, best, supporting };

}

export default class BestShotService {

    /**
     * The loser's rated shots in their most recent finished
     * matches, for isEligible's supporting-evidence check.
     * Reads the fair-play shot records (match_shot_records,
     * written at each match's teardown) and rates each stored
     * shot through the same feed derivation as live shots.
     *
     * The CURRENT match is excluded: its record is written by
     * keepShotRecord after settlement, so it is not in the
     * table yet at award time - and the caller passes this
     * match's shots directly as matchShots anyway.
     *
     * A prior match whose record was never saved (the write
     * failed, or it predates shot recording) simply contributes
     * no evidence: the prize then needs its supporting shots
     * from the matches that DO have records, and with none it
     * is refused rather than awarded on a guess.
     *
     * @param {{query: Function}} db
     * @param {string} userId
     * @param {object} [options]
     * @param {string} [options.excludeMatchId] - the match
     *   being settled now.
     * @param {number} [options.limit] - how many prior
     *   matches to read (BEST_SHOT.LOOKBACK_MATCHES).
     * @returns {Promise<{ok: boolean, matches?: object[][],
     *   error?: string}>} - matches: one rated-shot array
     *   per prior match, newest first.
     */
    static async recentShotsFor(db, userId, {
        excludeMatchId = null, limit = BEST_SHOT.LOOKBACK_MATCHES
    } = {}) {

        if (!db || typeof db.query !== "function" ||
            typeof userId !== "string" || !UUID_PATTERN.test(userId)) {
            return { ok: false, error: BEST_SHOT_ERROR.UNAUTHENTICATED };
        }

        const n = Math.min(
            Math.max(1, Math.trunc(Number(limit)) || 1),
            BEST_SHOT.LOOKBACK_MATCHES);

        const result = await db.query(
            `
            SELECT r.shots
            FROM match_shot_records r
            JOIN matches m ON m.id = r.match_id
            WHERE m.status = 'FINISHED'
            AND ($1 IS NULL OR m.id <> $1)
            AND EXISTS (
                SELECT 1 FROM match_players mp
                WHERE mp.match_id = m.id
                AND mp.user_id = $2
            )
            ORDER BY m.finished_at DESC NULLS LAST
            LIMIT $3
            `,
            [excludeMatchId, userId, n]
        );

        const matches = (result.rows || []).map((row) => {

            let shots = row.shots;

            if (typeof shots === "string") {
                try {
                    shots = JSON.parse(shots);
                } catch {
                    shots = [];
                }
            }

            if (!Array.isArray(shots)) {
                return [];
            }

            const summary = summarizeMatchShots(shots);

            return summary.ratedShotsByUserId[userId] || [];

        });

        return { ok: true, matches };

    }

    /**
     * Awards the prize after a lost match, when eligible. One
     * prize per match at most (UNIQUE user_id, match_id).
     *
     * @param {{query: Function}} db
     * @param {object} args - { userId, matchId, stakeLostUnits,
     *   matchShots, priorMatches, skinId } — skinId defaults to
     *   a common temporary skin; the caller picks the skin.
     */
    static async awardIfEligible(db, {
        userId, matchId, stakeLostUnits,
        matchShots = [], priorMatches = [], skinId = "midnight"
    } = {}) {

        if (typeof userId !== "string" || !UUID_PATTERN.test(userId)) {
            return { ok: false, error: BEST_SHOT_ERROR.UNAUTHENTICATED };
        }

        const check = isEligible({
            lost: true, stakeLostUnits, matchShots, priorMatches
        });

        if (!check.eligible) {
            return { ok: false, error: BEST_SHOT_ERROR.NOT_ELIGIBLE, ...check };
        }

        const { best } = check;

        const granted = await TemporarySkinService.grant(
            db, userId, skinId, BEST_SHOT.SKIN_DAYS, "BEST_SHOT");

        if (!granted.ok) {
            return { ok: false, error: BEST_SHOT_ERROR.NOT_ELIGIBLE, reason: "SKIN_GRANT_FAILED" };
        }

        const inserted = await db.query(
            `
            INSERT INTO best_shot_prizes
                (user_id, match_id, shot_number, score, skin_id,
                 stake_lost_units, expires_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz)
            ON CONFLICT (user_id, match_id) DO NOTHING
            RETURNING id
            `,
            [userId, matchId,
                Number.isInteger(best.n) ? best.n : null,
                best.score, skinId, stakeLostUnits, granted.expiresAt]
        );

        if (inserted.rows.length === 0) {
            return { ok: false, error: BEST_SHOT_ERROR.NOT_ELIGIBLE, reason: "ALREADY_AWARDED" };
        }

        return {
            ok: true,
            message: BEST_SHOT.MESSAGE,
            skinId,
            skinDays: BEST_SHOT.SKIN_DAYS,
            expiresAt: granted.expiresAt,
            score: best.score,
            // The clip reference: match + shot number + the
            // path the rendered clip spec is fetched from.
            clip: clipReference(matchId, best.n)
        };

    }

    /** The player's most recent best-shot prize, if any. */
    static async latest(db, userId) {

        if (typeof userId !== "string" || !UUID_PATTERN.test(userId)) {
            return { ok: false, error: BEST_SHOT_ERROR.UNAUTHENTICATED };
        }

        const result = await db.query(
            `
            SELECT match_id, shot_number, score, skin_id,
                   stake_lost_units, expires_at, created_at
            FROM best_shot_prizes
            WHERE user_id = $1
            ORDER BY created_at DESC
            LIMIT 1
            `,
            [userId]
        );

        if (result.rows.length === 0) {
            return { ok: true, prize: null };
        }

        const row = result.rows[0];

        return {
            ok: true,
            prize: {
                message: BEST_SHOT.MESSAGE,
                matchId: row.match_id,
                shotNumber: row.shot_number,
                score: Number(row.score),
                skinId: row.skin_id,
                stakeLostUnits: Number(row.stake_lost_units),
                expiresAt: row.expires_at instanceof Date
                    ? row.expires_at.toISOString()
                    : String(row.expires_at),
                clip: clipReference(row.match_id, row.shot_number)
            }
        };

    }

}
