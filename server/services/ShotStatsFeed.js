// ============================================================
// SHOT-STATS FEED - the ONE feed from the ShotRecorder into
// match settlement (2026-12-12, cross-workstream issue 7)
// ============================================================
//
// Three consumers need the same shot data, and until now each
// of them waited on a plumbing that did not exist:
//
//   * WS2 SkillPointService - per-player sub-scores
//     (pot / position / safety / break / clutch) at settlement
//   * WS5 DrillService - drill results as hidden-point feed
//     records (the consumer was unwired)
//   * WS4 BestShotService - real per-shot difficulty at match
//     end, for the best-shot prize
//
// This module is the single derivation. It takes the raw shot
// entries the ShotRecorder already holds (server.js hands them
// over at settlement time - see settlePaidMatch) and produces
// ONE summary:
//
//   {
//     shotCount,
//     statsByUserId: { [userId]: { shots, pots, fouls,
//       ballsPerTurn?, breakBalls?, eightBallWon? } },
//     ratedShotsByUserId: { [userId]: [ ratedShot, ... ] }
//   }
//
// * statsByUserId is the shape SkillPointService's
//   observedSubScores already consumes: pots/shots is the pot
//   sub-score, ballsPerTurn the position sub-score, breakBalls
//   the break sub-score, eightBallWon the clutch evidence.
//   A field is ABSENT when the match gave no evidence for it -
//   the skill side leaves that sub-score unchanged rather than
//   inventing a value. A player who took no shots gets no entry
//   at all: a forfeit with no shots says nothing about skill.
// * ratedShotsByUserId is the shape BestShotService's rateShot
//   already consumes: { n, userId, distance, cutAngleDeg,
//   pottedCount, safety, turnedTable, foul, scratch } - plus
//   `kept` (the shooter kept the table), carried for future
//   consumers. A shot that cannot be rated (no first contact,
//   no pre-shot table, object ball not on it) is skipped for
//   rating but still counted in the stats.
//
// ---- WHERE THE GEOMETRY COMES FROM ----
// A shot's difficulty is derived from the pre-shot table the
// recorder already stores (cue position, ball positions, the
// called pocket) plus the six pocket positions. The pockets
// are PoolTable.pocketPositions() - corners at (+/-2.4, +/-4.8)
// and sides at (+/-2.4, 0), from TABLE PLAY_WIDTH 4.8 /
// PLAY_LENGTH 9.6 - restated here rather than imported:
// PoolMatchState.js deliberately does not import PoolTable
// because that module pulls in Three.js, and this module runs
// on the server for the same reason. If the table size ever
// changes, this constant and the ShotStatsFeedTest pocket
// checks change with it.
//
// ---- WHAT CANNOT BE DERIVED ----
// Safety. A safety is an INTENT: a legal shot that pots
// nothing and leaves the opponent in trouble. From the
// server's own record a safety is indistinguishable from a
// miss - both are legal, pot nothing, and pass the turn - and
// there is no post-shot table in the record to tell whether
// the opponent was snookered. So every rated shot carries
// safety: false, turnedTable: false, and the best-shot prize
// scores on distance / cut / multi-ball alone. rateShot's
// safety branch stays for the day a safety signal exists;
// nothing here invents one. The drill feed is the one place a
// safety sub-score does come from (the safety drill measures
// exactly that), and it arrives through drillRecordToFeed
// below, not through match shots.

/** Play area, from PoolTable TABLE (see the header). */
export const TABLE_PLAY_WIDTH = 4.8;
export const TABLE_PLAY_LENGTH = 9.6;

/** The six pockets, in calledPocket index order (0-5). */
export const POCKETS = Object.freeze([
    { x: -TABLE_PLAY_WIDTH / 2, z: -TABLE_PLAY_LENGTH / 2 },
    { x: TABLE_PLAY_WIDTH / 2, z: -TABLE_PLAY_LENGTH / 2 },
    { x: -TABLE_PLAY_WIDTH / 2, z: 0 },
    { x: TABLE_PLAY_WIDTH / 2, z: 0 },
    { x: -TABLE_PLAY_WIDTH / 2, z: TABLE_PLAY_LENGTH / 2 },
    { x: TABLE_PLAY_WIDTH / 2, z: TABLE_PLAY_LENGTH / 2 }
]);

const finiteOr = (v, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
};

function dist(a, b) {
    return Math.hypot(a.x - b.x, a.z - b.z);
}

/**
 * Cut angle in degrees: 0 = straight (cue, object ball and
 * pocket collinear, object ball between cue and pocket),
 * 90 = thinnest. The angle between the cue-to-object line
 * and the object-to-pocket line. Null when either leg has
 * zero length (cue on top of the object ball, or the object
 * ball sitting in the pocket mouth).
 */
function cutAngleDeg(cue, objectBall, pocket) {

    const ax = objectBall.x - cue.x;
    const az = objectBall.z - cue.z;
    const bx = pocket.x - objectBall.x;
    const bz = pocket.z - objectBall.z;

    const aLen = Math.hypot(ax, az);
    const bLen = Math.hypot(bx, bz);

    if (aLen <= 0 || bLen <= 0) {
        return null;
    }

    const cos = Math.min(1, Math.max(-1,
        (ax * bx + az * bz) / (aLen * bLen)));

    return Math.acos(cos) * 180 / Math.PI;

}

/**
 * Rates one recorded shot for difficulty. Pure.
 *
 * @param {object} shot - a ShotRecorder entry: { n, userId,
 *   called, first, potted, foul, scratch, kept, table }.
 * @returns {object|null} the BestShotService.rateShot shape
 *   ({ n, userId, distance, cutAngleDeg, pottedCount, safety,
 *   turnedTable, foul, scratch, kept }) or null when the shot
 *   cannot be rated from its record.
 */
export function deriveShotDifficulty(shot = {}) {

    try {

        if (!shot || typeof shot !== "object") {
            return null;
        }

        const table = shot.table;

        if (!table || typeof table !== "object" ||
            !table.cue || !Number.isFinite(table.cue.x) ||
            !Number.isFinite(table.cue.z) ||
            !Array.isArray(table.balls)) {
            return null;
        }

        const first = shot.first;

        if (!Number.isInteger(first) || first < 1 || first > 15) {
            return null;
        }

        const objectBall = table.balls.find(
            (b) => b && b.number === first &&
                Number.isFinite(b.x) && Number.isFinite(b.z));

        if (!objectBall) {
            return null;
        }

        // The pocket the shooter NOMINATED. Without a call the
        // target is the pocket the first-contact ball could
        // most plausibly have been aimed at: the smallest cut
        // angle, which is also the most conservative reading
        // (the easiest interpretation never overstates the
        // difficulty). The record does not say which pocket a
        // potted ball actually fell into, so a combination or
        // a kiss that drops another ball is rated - if at all -
        // against the first-contact ball's own most makeable
        // pocket, never against a pocket it could not reach.
        //
        // A cut over 90 degrees means the assumed pocket is
        // geometrically unreachable for this ball: an object
        // ball only ever travels within 90 degrees of the cue
        // ball's line. Such a shot is NOT rated as maximally
        // hard - it is not rated at all (null): the pot, if
        // one happened, cannot be attributed to this aim.
        let pocket;
        let cut;

        if (Number.isInteger(shot.called) &&
            shot.called >= 0 && shot.called < POCKETS.length) {
            pocket = POCKETS[shot.called];
            cut = cutAngleDeg(table.cue, objectBall, pocket);
        } else {
            pocket = null;
            cut = Infinity;
            for (const candidate of POCKETS) {
                const candidateCut = cutAngleDeg(
                    table.cue, objectBall, candidate);
                if (candidateCut !== null && candidateCut < cut) {
                    cut = candidateCut;
                    pocket = candidate;
                }
            }
        }

        if (!pocket || cut === null || cut > 90) {
            return null;
        }

        const cueToObject = dist(table.cue, objectBall);
        const objectToPocket = dist(objectBall, pocket);

        return {
            n: Number.isInteger(shot.n) ? shot.n : null,
            userId: typeof shot.userId === "string" ? shot.userId : null,
            // Table lengths (PLAY_LENGTH), the unit rateShot
            // expects (0-2, longer = harder).
            distance: (cueToObject + objectToPocket) / TABLE_PLAY_LENGTH,
            cutAngleDeg: cut,
            pottedCount: Array.isArray(shot.potted)
                ? shot.potted.length
                : 0,
            // Not derivable from the server record - see the
            // header. Never invented.
            safety: false,
            turnedTable: false,
            foul: shot.foul === true,
            scratch: shot.scratch === true,
            kept: shot.kept === true
        };

    } catch {
        return null;
    }

}

/**
 * The whole match, from the recorder's entries. Pure.
 *
 * @param {object[]} shots - ShotRecorder entries, in order.
 * @param {object} [options]
 * @param {string} [options.winnerUserId] - eightBallWon is
 *   credited only to the winner: potting the 8 on a foul
 *   LOSES the game, so a loser's game-ending 8 is not an
 *   8-ball win.
 * @returns {object} { shotCount, statsByUserId,
 *   ratedShotsByUserId } - see the header.
 */
export function summarizeMatchShots(shots = [], { winnerUserId = null } = {}) {

    const list = Array.isArray(shots) ? shots : [];

    const statsByUserId = {};
    const ratedShotsByUserId = {};

    // A turn is a maximal run of consecutive shots by one
    // player: potting keeps the table (same run), missing or
    // fouling passes it (a new run for the other player).
    // ballsPerTurn is pots per turn, the position evidence
    // SkillPointService already reads.
    let runUserId = null;
    let runCount = 0;

    for (const shot of list) {

        if (!shot || typeof shot !== "object") {
            continue;
        }

        const userId = typeof shot.userId === "string" &&
            shot.userId !== "" ? shot.userId : null;

        if (userId === null) {
            continue;
        }

        let stats = statsByUserId[userId];

        if (!stats) {
            stats = statsByUserId[userId] = {
                shots: 0,
                pots: 0,
                fouls: 0,
                turns: 0,
                breakShots: 0,
                breakBalls: 0
            };
        }

        stats.shots += 1;

        if (userId !== runUserId) {
            runUserId = userId;
            runCount += 1;
            stats.turns += 1;
        }

        const potted = Array.isArray(shot.potted) ? shot.potted : [];

        stats.pots += potted.length;

        if (shot.foul === true) {
            stats.fouls += 1;
        }

        if (shot.table && shot.table.isBreak === true) {
            stats.breakShots += 1;
            stats.breakBalls += potted.length;
        }

        // The 8, potted on the game-ending shot, by the winner.
        if (shot.over === true && potted.includes(8) &&
            winnerUserId !== null && userId === winnerUserId) {
            stats.eightBallWon = true;
        }

        const rated = deriveShotDifficulty(shot);

        if (rated) {
            (ratedShotsByUserId[userId] ||= []).push(rated);
        }

    }

    // Shape the stats into exactly what observedSubScores
    // reads. ballsPerTurn only when the player shot;
    // breakBalls only when they took a break shot; the rest
    // of the counting fields are internal to this function.
    for (const stats of Object.values(statsByUserId)) {
        stats.ballsPerTurn = stats.turns > 0
            ? stats.pots / stats.turns
            : 0;
        if (stats.breakShots === 0) {
            delete stats.breakBalls;
        }
        delete stats.turns;
        delete stats.breakShots;
    }

    return {
        shotCount: list.length,
        statsByUserId,
        ratedShotsByUserId
    };

}

/**
 * A DrillService feed record, normalised to the same
 * observation shape the match feed produces for the skill
 * side: five sub-scores on 0-1000, null when the drill does
 * not measure that sub-skill. Drill sub-scores are 0-100;
 * `control` is the position sub-score under its drill name.
 * No clutch evidence comes from a drill.
 *
 * @param {object} record - a DrillService feed record.
 * @returns {object} { pot, position, safety, break, clutch }
 */
export function drillRecordToFeed(record = {}) {

    const sub = (record && record.subScores) || {};

    const scale = (v) => {
        if (v === null || v === undefined) {
            return null;
        }
        const n = Number(v);
        return Number.isFinite(n)
            ? Math.min(1000, Math.max(0, Math.round(n * 10)))
            : null;
    };

    return {
        pot: scale(sub.pot),
        position: scale(sub.control),
        safety: scale(sub.safety),
        break: scale(sub.break),
        clutch: null
    };

}

export default {
    TABLE_PLAY_WIDTH,
    TABLE_PLAY_LENGTH,
    POCKETS,
    deriveShotDifficulty,
    summarizeMatchShots,
    drillRecordToFeed
};
