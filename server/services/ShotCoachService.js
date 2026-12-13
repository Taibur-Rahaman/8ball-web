// ============================================================
// SHOT COACH - skeleton (WS5, 2026-12-12)
// ============================================================
//
// Plan §9: after a match, show 2-3 missed shots with the
// ghost-ball line the player should have used - using the
// same solver as PRO. Helps beginners improve, keeps them
// playing.
//
// ---- THE SOLVER ----
// The plan comes from PracticeAI.js (planShotPro, the PRO
// planner: Monte Carlo + depth-2 Expectimax). This module
// does NOT build a solver: it asks the existing one what it
// would have played on the table as it stood before the
// missed shot, and reports the answer.
//
// ---- THE BOUNDARY ----
// PracticeAI.js's header says nothing there is imported by
// the server, because a computer posing as a person in a
// money match is not something that file can be wired into.
// This import is the one deliberate, narrow exception, and
// it stays inside it:
//
//   * post-match analysis ONLY - the coach runs after the
//     match is over, on recorded shots, never during play;
//   * read-only - it plans, it never shoots, never moves a
//     turn, never touches a wallet, a stake or a settlement;
//   * the server never asks it for a shot to PLAY, only for
//     the line a player SHOULD have used.
//
// If that boundary is ever judged too wide, the coach moves
// out of this process (a worker that reads replays) instead
// of the import moving in.
//
// ---- WHAT COUNTS AS MISSED ----
// A shot by the player that potted nothing and was not a
// foul. Break shots are skipped: the break is a scatter, not
// a pot to coach. A missed shot with no pre-shot table
// snapshot is skipped too - the solver cannot plan on a
// table it cannot see - and the response says how many were
// skipped, so "no coach lines" is diagnosable instead of
// silent.
//
// ---- WHICH 2-3 ----
// Missed shots ranked by the suggested line's chance: the
// ones the player most should have made come first. At most
// MAX_COACH_SHOTS lines are returned.

import {
    planShotPro, potCandidates
} from "../../src/game3d/practice/PracticeAI.js";

/** Most missed shots the coach shows. Plan §9: 2-3. */
export const MAX_COACH_SHOTS = 3;

/**
 * The suggested line for one missed shot, in the numbers
 * the client draws: the ghost-ball position, the cue-ball
 * direction, the object ball's direction to the pocket, the
 * pocket, the power, and the solver's chance. Nothing here
 * is a new invention - every field comes from the
 * candidate the PRO planner returned.
 */
function suggestionFrom(candidate) {

    if (!candidate) {
        return null;
    }

    return {
        targetBall: candidate.number,
        pocket: candidate.pocket,
        ghost: candidate.ghost
            ? { x: candidate.ghost.x, z: candidate.ghost.z }
            : null,
        direction: candidate.direction
            ? { x: candidate.direction.x, z: candidate.direction.z }
            : null,
        objectDir: candidate.objectDir
            ? { x: candidate.objectDir.x, z: candidate.objectDir.z }
            : null,
        power: candidate.power,
        chance: candidate.chance,
        cutDeg: typeof candidate.cut === "number"
            ? candidate.cut
            : null
    };

}

/**
 * What the PRO solver would have played on `table`.
 * planShotPro first (Monte Carlo + Expectimax, seeded so
 * the answer is stable); potCandidates as the fallback when
 * it finds nothing. Returns the suggestion, or null.
 */
export function suggestLine(table, random = Math.random) {

    try {

        if (!table || !table.cue ||
            !Array.isArray(table.balls) ||
            !Array.isArray(table.targets)) {
            return null;
        }

        const planned = planShotPro(table, { random });

        if (planned && planned.candidate) {
            return suggestionFrom(planned.candidate);
        }

        const candidates = potCandidates(
            table, table.cue.x, table.cue.z);

        if (!candidates || candidates.length === 0) {
            return null;
        }

        const best = [...candidates]
            .sort((a, b) => (b.score || 0) - (a.score || 0))[0];

        return suggestionFrom(best);

    } catch {
        return null;
    }

}

/**
 * The coach report for one player's missed shots in a
 * finished match.
 *
 * @param {object} args
 * @param {Array} args.shots - recorded shots (ShotRecorder
 *   entries, each with an optional `table` snapshot).
 * @param {string} args.userId - the player being coached.
 * @param {Function} [args.random] - injectable for tests.
 * @returns {{ shots: Array, missed: number, skippedNoTable: number }}
 *   `shots` holds at most MAX_COACH_SHOTS entries:
 *   { shotNumber, targetBall, pocket, ghost, direction,
 *     objectDir, power, chance, cutDeg }.
 */
export function coachForMatch({ shots, userId, random } = {}) {

    const empty = { shots: [], missed: 0, skippedNoTable: 0 };

    if (!Array.isArray(shots) ||
        typeof userId !== "string" || userId === "") {
        return empty;
    }

    const missed = [];

    for (const shot of shots) {

        if (!shot || shot.userId !== userId) {
            continue;
        }

        // A pot is not a miss; a foul is a rules failure, not
        // an aim failure; a break is a scatter, not a pot.
        if ((Array.isArray(shot.potted) && shot.potted.length > 0) ||
            shot.foul ||
            (shot.table && shot.table.isBreak)) {
            continue;
        }

        missed.push(shot);

    }

    const ranked = [];

    let skippedNoTable = 0;

    for (const shot of missed) {

        if (!shot.table) {
            skippedNoTable += 1;
            continue;
        }

        const suggestion = suggestLine(shot.table, random);

        if (!suggestion) {
            skippedNoTable += 1;
            continue;
        }

        ranked.push({ shotNumber: shot.n, ...suggestion });

    }

    // The ones the player most should have made, first.
    ranked.sort((a, b) => (b.chance || 0) - (a.chance || 0));

    return {
        shots: ranked.slice(0, MAX_COACH_SHOTS),
        missed: missed.length,
        skippedNoTable
    };

}
