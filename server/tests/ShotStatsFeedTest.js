// ============================================================
// SHOT-STATS FEED - the ONE feed (2026-12-12,
// cross-workstream issue 7)
// ============================================================
//
// The feed is pure: ShotRecorder entries in, one summary out
// (per-player skill stats + per-player rated shots), plus the
// drill-record normaliser. No database, no sockets, runs
// anywhere. What this suite pins:
//   * difficulty is derived from the pre-shot table, never
//     guessed: distance in table lengths, cut angle 0-90
//   * the called pocket is honoured; without a call the most
//     makeable pocket is the conservative reading
//   * a geometrically impossible pot is NOT rated (null),
//     never scored as maximally hard
//   * a foul / scratch rates zero however hard the shot looked
//   * safety is never invented (always false - the server
//     record cannot tell a safety from a miss)
//   * per-player stats: pots/shots, balls per turn, break
//     balls, and the 8-ball win credited only to the winner
//   * the summary plugs straight into SkillPointService's
//     observedSubScores and BestShotService's rateShot /
//     isEligible with no reshaping
//   * ShotRecorder.peek reads without taking, and the entry
//     carries the scratch the feed rates on
//
// Run: node server/tests/ShotStatsFeedTest.js
//      npm test -- --filter=ShotStatsFeed

import {
    TABLE_PLAY_WIDTH,
    TABLE_PLAY_LENGTH,
    POCKETS,
    deriveShotDifficulty,
    summarizeMatchShots,
    drillRecordToFeed
} from "../services/ShotStatsFeed.js";
import ShotRecorder, { shotEntry } from "../services/ShotRecorder.js";
import { observedSubScores } from "../services/SkillPointService.js";
import { rateShot, isEligible } from "../services/BestShotService.js";
import { BEST_SHOT } from "../config/rewards.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const close = (a, b, eps = 0.01) => Math.abs(a - b) <= eps;

const W = "11111111-1111-4111-8111-111111111111";
const L = "22222222-2222-4222-8222-222222222222";
const USDT = 1_000_000;

/** Pre-shot table: cue (0,0), ball 1 at (1.2, 2.4). */
const tableFor = (ballNumber, { isBreak = false } = {}) => ({
    cue: { x: 0, z: 0 },
    balls: [{ number: ballNumber, x: 1.2, z: 2.4 }],
    targets: [ballNumber],
    group: "NONE",
    isBreak,
    eightOn: ballNumber === 8,
    ballInHand: false,
    zone: "ANYWHERE"
});

const entry = (n, userId, {
    called = 5, first = 1, potted = [], foul = false,
    scratch = false, nextPlayerId = userId, over = false,
    table = tableFor(1)
} = {}) => shotEntry(n, {
    userId,
    direction: { x: 0.44, z: -0.89 },
    power: 0.5,
    english: null,
    calledPocket: called,
    result: {
        pocketedBalls: potted,
        firstContactBall: first,
        foul,
        scratch,
        foulReason: foul ? "NO_RAIL" : null,
        nextPlayerId,
        gameOver: over
    },
    table
});

section("A. pockets and per-shot difficulty");

{
    check("A1 six pockets: corners at (+/-2.4, +/-4.8), sides at (+/-2.4, 0)",
        POCKETS.length === 6 &&
        POCKETS[0].x === -2.4 && POCKETS[0].z === -4.8 &&
        POCKETS[2].x === -2.4 && POCKETS[2].z === 0 &&
        POCKETS[5].x === 2.4 && POCKETS[5].z === 4.8 &&
        TABLE_PLAY_WIDTH === 4.8 && TABLE_PLAY_LENGTH === 9.6);

    const easy = deriveShotDifficulty(
        entry(1, W, { called: 5, first: 1, potted: [1] }));
    check("A2 a short straight pot: distance ~0.56 table lengths, cut ~0",
        easy && close(easy.distance, 0.559) &&
        close(easy.cutAngleDeg, 0, 0.001) &&
        easy.pottedCount === 1 && easy.foul === false &&
        easy.scratch === false && easy.kept === true,
        JSON.stringify(easy));
    check("A3 that easy pot rates low",
        easy && rateShot(easy) < 30, String(easy && rateShot(easy)));

    const thin = deriveShotDifficulty(entry(2, W, {
        called: 3, first: 1, potted: [1],
        table: {
            cue: { x: 0, z: -4 },
            balls: [{ number: 1, x: 0, z: 0 }],
            targets: [1], group: "NONE", isBreak: false,
            eightOn: false, ballInHand: false, zone: "ANYWHERE"
        }
    }));
    check("A4 a thin cut across the table: distance ~0.67, cut 90",
        thin && close(thin.distance, 0.667) &&
        close(thin.cutAngleDeg, 90, 0.001),
        JSON.stringify(thin));

    // Same layout as A2, but the shooter CALLED pocket 4
    // (top-left) instead of the straight pocket 5: the cut
    // must follow the call (~83), not the easiest pocket (0).
    const called = deriveShotDifficulty(
        entry(3, W, { called: 4, first: 1, potted: [1] }));
    check("A5 the called pocket is honoured over the easiest one",
        called && called.cutAngleDeg > 80 &&
        close(called.distance, 0.73),
        JSON.stringify(called));

    // No call: the most makeable pocket is the reading, so
    // the same layout rates exactly like the straight call.
    const noCall = deriveShotDifficulty(
        entry(4, W, { called: null, first: 1, potted: [1] }));
    check("A6 without a call the most makeable pocket is used",
        noCall && close(noCall.cutAngleDeg, 0, 0.001) &&
        close(noCall.distance, 0.559),
        JSON.stringify(noCall));

    // Cue between the object ball and its called pocket: the
    // cut is over 90, the pot cannot be attributed to this
    // aim - unrated, never maximally hard.
    const impossible = deriveShotDifficulty(entry(5, W, {
        called: 3, first: 1, potted: [1],
        table: {
            cue: { x: 2.0, z: 0.5 },
            balls: [{ number: 1, x: 0, z: 0 }],
            targets: [1], group: "NONE", isBreak: false,
            eightOn: false, ballInHand: false, zone: "ANYWHERE"
        }
    }));
    check("A7 a geometrically impossible pot is not rated (null)",
        impossible === null);

    check("A8 no pre-shot table, no first contact, or a missing object ball: null",
        deriveShotDifficulty({ n: 1, userId: W, first: 1, potted: [] }) === null &&
        deriveShotDifficulty(entry(6, W, {
            called: 5, first: null, potted: []
        })) === null &&
        deriveShotDifficulty(entry(7, W, {
            called: 5, first: 2, potted: []
        })) === null);

    const foulShot = deriveShotDifficulty(
        entry(8, W, { called: 5, first: 1, potted: [1], foul: true }));
    check("A9 a foul rates zero however hard the shot looked",
        foulShot && foulShot.foul === true &&
        rateShot(foulShot) === 0);

    const scratchShot = deriveShotDifficulty(
        entry(9, W, { called: 5, first: 1, potted: [1], scratch: true }));
    check("A10 a scratch rates zero however hard the shot looked",
        scratchShot && scratchShot.scratch === true &&
        rateShot(scratchShot) === 0);

    check("A11 safety is never invented: always false, even on a good shot",
        easy && easy.safety === false && easy.turnedTable === false);
}

section("B. the match summary: stats and rated shots");

const matchShots = [
    entry(1, W, { potted: [1, 2], table: tableFor(1, { isBreak: true }) }),
    entry(2, W, { potted: [3] }),
    entry(3, L, { potted: [], nextPlayerId: W }),
    entry(4, W, { potted: [4, 5] }),
    entry(5, L, { potted: [6] }),
    entry(6, L, { potted: [], foul: true, nextPlayerId: W }),
    entry(7, W, {
        called: 5, first: 8, potted: [8], over: true, table: tableFor(8)
    })
];

{
    const feed = summarizeMatchShots(matchShots, { winnerUserId: W });

    check("B1 the summary counts every recorded shot",
        feed.shotCount === 7);

    const w = feed.statsByUserId[W];
    check("B2 winner stats: 4 shots, 6 pots, 3 turns, 2 break balls, 8-ball won",
        w && w.shots === 4 && w.pots === 6 && w.fouls === 0 &&
        w.ballsPerTurn === 2 && w.breakBalls === 2 &&
        w.eightBallWon === true,
        JSON.stringify(w));

    const l = feed.statsByUserId[L];
    check("B3 loser stats: 3 shots, 1 pot, 2 turns, 1 foul, no break or 8-ball evidence",
        l && l.shots === 3 && l.pots === 1 && l.fouls === 1 &&
        l.ballsPerTurn === 0.5 && !("breakBalls" in l) &&
        !("eightBallWon" in l),
        JSON.stringify(l));

    check("B4 every ratable shot is rated, per player",
        (feed.ratedShotsByUserId[W] || []).length === 4 &&
        (feed.ratedShotsByUserId[L] || []).length === 3);

    check("B5 the feed stats plug straight into observedSubScores",
        (() => {
            const wObs = observedSubScores({
                ...w, won: true, opponentPoint: 1000, point: 1000
            });
            const lObs = observedSubScores({
                ...l, won: false, opponentPoint: 1000, point: 1000
            });
            return wObs.pot === 1000 && wObs.position === 667 &&
                wObs.break === 667 && wObs.clutch === 850 &&
                wObs.safety === null &&
                lObs.pot === 333 && lObs.position === 167 &&
                lObs.break === null && lObs.clutch === 450;
        })(),
        JSON.stringify({
            w: observedSubScores({ ...w, won: true, opponentPoint: 1000, point: 1000 }),
            l: observedSubScores({ ...l, won: false, opponentPoint: 1000, point: 1000 })
        }));

    const noWinner = summarizeMatchShots(matchShots);
    check("B6 without a winner nobody is credited with the 8-ball",
        !noWinner.statsByUserId[W].eightBallWon);

    const wrongWinner = summarizeMatchShots(matchShots, { winnerUserId: L });
    check("B7 the 8-ball is not credited to the loser who did not pot it",
        !wrongWinner.statsByUserId[W].eightBallWon &&
        !wrongWinner.statsByUserId[L].eightBallWon);

    const empty = summarizeMatchShots([]);
    check("B8 an empty match (forfeit, no shots) has no entries at all",
        empty.shotCount === 0 &&
        Object.keys(empty.statsByUserId).length === 0 &&
        Object.keys(empty.ratedShotsByUserId).length === 0);

    const unattributed = summarizeMatchShots([
        entry(1, W, { potted: [1] }),
        { ...entry(2, W, { potted: [1] }), userId: null }
    ], { winnerUserId: W });
    check("B9 a shot with no player id is skipped, not attributed",
        unattributed.statsByUserId[W].shots === 1 &&
        Object.keys(unattributed.statsByUserId).length === 1);
}

section("C. drill records normalise to the same observation");

{
    check("C1 a long-pot drill: pot + position, the rest null",
        JSON.stringify(drillRecordToFeed({
            userId: W, kind: "drill", drill: "long-pot",
            subScores: { pot: 80, control: 75, safety: null, break: null }
        })) === JSON.stringify({
            pot: 800, position: 750, safety: null, break: null, clutch: null
        }));

    check("C2 a break drill: break only",
        JSON.stringify(drillRecordToFeed({
            userId: W, kind: "drill", drill: "break",
            subScores: { pot: null, control: null, safety: null, break: 40 }
        })) === JSON.stringify({
            pot: null, position: null, safety: null, break: 400, clutch: null
        }));

    check("C3 a safety drill: safety only",
        drillRecordToFeed({
            userId: W, kind: "drill", drill: "safety",
            subScores: { pot: null, control: null, safety: 75, break: null }
        }).safety === 750);

    check("C4 a record with no sub-scores is all null, never zero",
        JSON.stringify(drillRecordToFeed({ userId: W })) === JSON.stringify({
            pot: null, position: null, safety: null, break: null, clutch: null
        }));
}

section("D. the feed reaches the best-shot prize");

{
    // Great shot, found by geometry search: cue (2.23, 4.47),
    // ball (-2.26, 4.52), pocket 0, three balls - distance
    // 1.439, cut 89.8, rateShot 85.
    const great = deriveShotDifficulty(entry(1, L, {
        called: 0, first: 1, potted: [1, 2, 3],
        table: {
            cue: { x: 2.23, z: 4.47 },
            balls: [{ number: 1, x: -2.26, z: 4.52 }],
            targets: [1], group: "NONE", isBreak: false,
            eightOn: false, ballInHand: false, zone: "ANYWHERE"
        }
    }));
    check("D1 a real feed-derived shot can score at or above the prize bar",
        great && rateShot(great) >= BEST_SHOT.MIN_SCORE,
        great && `${rateShot(great)} (distance ${great.distance.toFixed(3)}, cut ${great.cutAngleDeg.toFixed(1)})`);

    // Single-pot support, also found by search: cue (2.37,
    // -4.23), ball (-0.56, -4.51), pocket 4 - distance 1.295,
    // cut 84.3, rateShot 60.
    const supportShot = deriveShotDifficulty(entry(1, L, {
        called: 4, first: 1, potted: [1],
        table: {
            cue: { x: 2.37, z: -4.23 },
            balls: [{ number: 1, x: -0.56, z: -4.51 }],
            targets: [1], group: "NONE", isBreak: false,
            eightOn: false, ballInHand: false, zone: "ANYWHERE"
        }
    }));
    check("D2 a real feed-derived single pot can back it (support bar 60)",
        supportShot && rateShot(supportShot) >= BEST_SHOT.SUPPORT_MIN_SCORE,
        supportShot && String(rateShot(supportShot)));

    const eligible = isEligible({
        lost: true, stakeLostUnits: 5 * USDT,
        matchShots: [great],
        priorMatches: [[supportShot], [supportShot]]
    });
    check("D3 feed-derived shots qualify the prize end to end",
        eligible.eligible && eligible.best.score >= BEST_SHOT.MIN_SCORE,
        JSON.stringify(eligible));

    const noSupport = isEligible({
        lost: true, stakeLostUnits: 5 * USDT,
        matchShots: [great],
        priorMatches: [[
            deriveShotDifficulty(entry(1, L, { called: 5, first: 1, potted: [1] }))
        ], []]
    });
    check("D4 the same great shot without supporting evidence wins nothing",
        !noSupport.eligible &&
        noSupport.reason === "NO_CONSISTENT_EVIDENCE");
}

section("E. ShotRecorder.peek and the scratch field");

{
    const recorder = new ShotRecorder();
    const id = "match-peek";

    check("E1 peek on an unknown match is null, never a throw",
        recorder.peek(id) === null &&
        recorder.peek(null) === null &&
        recorder.peek(42) === null);

    recorder.add(id, {
        userId: W, direction: { x: 0, z: 1 }, power: 0.5,
        english: null, calledPocket: 5,
        result: {
            pocketedBalls: [1], firstContactBall: 1, foul: false,
            nextPlayerId: W, gameOver: false
        },
        table: tableFor(1)
    });
    recorder.add(id, {
        userId: L, direction: { x: 0, z: 1 }, power: 0.5,
        english: null, calledPocket: 5,
        result: {
            pocketedBalls: [], firstContactBall: 1, foul: false,
            scratch: true, nextPlayerId: W, gameOver: false
        },
        table: tableFor(1)
    });

    const peeked = recorder.peek(id);
    check("E2 peek returns the shots and leaves them in place",
        peeked && peeked.length === 2 && recorder.count(id) === 2);

    check("E3 the entry carries the scratch (and defaults it false)",
        peeked[1].scratch === true && peeked[0].scratch === false);

    const taken = recorder.take(id);
    check("E4 take still removes, and a second take is null",
        taken && taken.length === 2 && recorder.take(id) === null &&
        recorder.peek(id) === null);

    check("E5 a peeked list is a copy: mutating it does not disturb the recorder",
        (() => {
            recorder.add(id, {
                userId: W, direction: { x: 0, z: 1 }, power: 0.5,
                english: null, calledPocket: 5,
                result: {
                    pocketedBalls: [1], firstContactBall: 1,
                    foul: false, nextPlayerId: W, gameOver: false
                },
                table: tableFor(1)
            });
            const copy = recorder.peek(id);
            copy.pop();
            return recorder.count(id) === 1;
        })());
}

console.log(`\nSHOT-STATS FEED: ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
