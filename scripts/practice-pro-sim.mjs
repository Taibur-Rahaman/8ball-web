// Human Model (strongest Practice computer, internal PRO)
// measurement, Step457A (search: collision-aware
// cue finish/modelled break-out, softer pace, problem-ball
// bank/combo/kick, per-ball chain value, wider branching).
// Real physics + the game's own rules (ServerPoolSimulation),
// PRO vs each visible Practice tier (MODEL_EASY/MEDIUM/HARD),
// alternating who breaks. Practice only: free, disclosed
// computer opponent, no money path. Reports measured rates
// only - never a claimed 100%.
//
// Definitions:
//   win            PRO wins the game (rules.winner).
//   firstVisitRunOut  the first time the table comes to PRO
//                  (its break, or after the opponent's first
//                  visit ends), PRO wins without the opponent
//                  shooting again.
//   breakAndRun    PRO breaks, pots on the break visit and
//                  wins without the opponent shooting.
// Usage: node scripts/practice-pro-sim.mjs [gamesPerTier] [seed]
//        node scripts/practice-pro-sim.mjs 20 455 --json out.json
import fs from "node:fs";
import ServerPoolSimulation from "../server/game/ServerPoolSimulation.js";
import {
    planShot, execute, planPlacement, describeTable
} from "../src/game3d/practice/PracticeAI.js";
import { PRACTICE_LEVEL } from "../src/game3d/practice/practiceLevels.js";

function seeded(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const games = Math.max(1, Number(process.argv[2] || 20));
const baseSeed = Number(process.argv[3] || 455);
const jsonAt = process.argv.indexOf("--json");
const jsonPath = jsonAt >= 0 ? process.argv[jsonAt + 1] : null;
const tierAt = process.argv.indexOf("--tier");
const TIERS = tierAt >= 0 ? [process.argv[tierAt + 1]]
    : [PRACTICE_LEVEL.MODEL_EASY, PRACTICE_LEVEL.MODEL_MEDIUM,
        PRACTICE_LEVEL.MODEL_HARD];

const sim = await ServerPoolSimulation.create();
const g = sim.gameplay;
const quiet = (fn) => {
    const log = console.log;
    console.log = () => {};
    try { return fn(); } finally { console.log = log; }
};

function playGame(opponentLevel, proSeat, random) {
    quiet(() => sim.reset());
    const levelFor = (seat) =>
        seat === proSeat ? PRACTICE_LEVEL.PRO : opponentLevel;
    let shots = 0;
    let proShots = 0;
    let proPots = 0;
    let proPlanMs = 0;
    let proPlanMaxMs = 0;
    let safetyShots = 0;
    let bankShots = 0;
    let kickShots = 0;
    let comboShots = 0;
    // Visit tracking for the run-out definitions.
    let proVisits = 0;
    let lastSeat = null;
    let firstVisitWon = false;
    let breakAndRun = false;
    let opponentShotAfterProFirstVisit = false;
    let proFirstVisitOver = false;
    let firstVisitPots = 0;
    let firstVisitShots = 0;

    while (!g.rules.gameOver && shots < 220) {
        const seat = g.rules.currentPlayerId;
        const level = levelFor(seat);
        if (seat !== lastSeat) {
            if (seat === proSeat) {
                proVisits += 1;
            } else if (proVisits >= 1) {
                opponentShotAfterProFirstVisit = true;
                proFirstVisitOver = true;
            }
            lastSeat = seat;
        }
        let table = describeTable(g);
        if (table.ballInHand) {
            const zone = table.zone;
            const spot = planPlacement(table, {
                level, random, strongest: level === PRACTICE_LEVEL.PRO,
                canPlace: (p) => g.ballInHand.canPlaceCueBall(p, zone).valid
            });
            if (!spot || !g.placeCueBall(spot).placed) {
                return { winner: null, shots, refused: true,
                    proShots, proPots, proPlanMs, proPlanMaxMs,
                    safetyShots, bankShots, kickShots, comboShots,
                    firstVisitWon,
                    breakAndRun, proVisits };
            }
            table = describeTable(g);
        }
        const t0 = performance.now();
        const plan = planShot(table, { level, random, strongest: level === PRACTICE_LEVEL.PRO });
        if (seat === proSeat) {
            const ms = performance.now() - t0;
            proPlanMs += ms;
            proPlanMaxMs = Math.max(proPlanMaxMs, ms);
            proShots += 1;
            if (plan.kind === "SAFETY") safetyShots += 1;
            if (plan.trick === "BANK") bankShots += 1;
            if (plan.trick === "KICK") kickShots += 1;
            if (plan.trick === "COMBO") comboShots += 1;
        }
        const shot = execute(plan, { level, random });
        const result = quiet(() => sim.executeShot(
            shot.direction, shot.power, shot.englishX,
            shot.englishY, shot.calledPocket));
        shots += 1;
        if (!result.accepted) {
            return { winner: null, shots, refused: true,
                proShots, proPots, proPlanMs, proPlanMaxMs,
                safetyShots, bankShots, kickShots, comboShots,
                    firstVisitWon,
                breakAndRun, proVisits };
        }
        if (seat === proSeat && result.result &&
                Array.isArray(result.result.pocketedBalls)) {
            const potted = result.result.pocketedBalls
                .filter((n) => n !== 0).length;
            proPots += potted;
            if (proVisits === 1 && !proFirstVisitOver) {
                firstVisitPots += potted;
                firstVisitShots += 1;
            }
        }
    }
    const winner = g.rules.gameOver ? g.rules.winner : null;
    if (winner === proSeat && proVisits === 1 &&
            !opponentShotAfterProFirstVisit && !proFirstVisitOver) {
        firstVisitWon = true;
        // Break-and-run: PRO also had the break (seat 1 breaks).
        breakAndRun = proSeat === 1;
    }
    return { winner, shots, refused: false, proShots, proPots,
        proPlanMs, proPlanMaxMs, safetyShots, bankShots, kickShots, comboShots,
        firstVisitWon, firstVisitPots, firstVisitShots,
        breakAndRun, proVisits };
}

const report = { gamesPerTier: games, seed: baseSeed, tiers: {} };
for (const tier of TIERS) {
    const agg = { games, wins: 0, losses: 0, unfinished: 0,
        firstVisitRunOuts: 0, breakGames: 0, breakAndRuns: 0,
        shots: 0, proShots: 0, proPots: 0, safetyShots: 0,
        bankShots: 0, kickShots: 0, comboShots: 0,
        planMs: 0, planMaxMs: 0, proVisits: 0,
        firstVisitPots: 0, firstVisitShots: 0 };
    for (let i = 0; i < games; i += 1) {
        const proSeat = i % 2 === 0 ? 1 : 2; // alternate break
        const r = playGame(tier, proSeat,
            seeded(baseSeed * 100003 + i * 7919 +
                [PRACTICE_LEVEL.MODEL_EASY, PRACTICE_LEVEL.MODEL_MEDIUM,
                PRACTICE_LEVEL.MODEL_HARD].indexOf(tier) * 104729));
        if (r.winner === proSeat) agg.wins += 1;
        else if (r.winner === null) agg.unfinished += 1;
        else agg.losses += 1;
        if (r.firstVisitWon) agg.firstVisitRunOuts += 1;
        if (proSeat === 1) {
            agg.breakGames += 1;
            if (r.breakAndRun) agg.breakAndRuns += 1;
        }
        agg.shots += r.shots;
        agg.proShots += r.proShots;
        agg.proPots += r.proPots;
        agg.safetyShots += r.safetyShots;
        agg.bankShots += r.bankShots;
        agg.kickShots += r.kickShots || 0;
        agg.comboShots += r.comboShots || 0;
        agg.planMs += r.proPlanMs;
        agg.planMaxMs = Math.max(agg.planMaxMs, r.proPlanMaxMs);
        agg.proVisits += r.proVisits;
        agg.firstVisitPots += r.firstVisitPots || 0;
        agg.firstVisitShots += r.firstVisitShots || 0;
    }
    agg.winRate = agg.wins / games;
    agg.firstVisitRunOutRate = agg.firstVisitRunOuts / games;
    agg.breakAndRunRate = agg.breakGames
        ? agg.breakAndRuns / agg.breakGames : 0;
    agg.avgPlanMs = agg.proShots ? agg.planMs / agg.proShots : 0;
    report.tiers[tier] = agg;
    console.log(
        `Human Model vs ${tier}: win ${agg.wins}/${games} ` +
        `(${(100 * agg.winRate).toFixed(1)}%) loss ${agg.losses} ` +
        `unfinished ${agg.unfinished} | first-visit run-out ` +
        `${agg.firstVisitRunOuts}/${games} ` +
        `(${(100 * agg.firstVisitRunOutRate).toFixed(1)}%) | ` +
        `break-and-run ${agg.breakAndRuns}/${agg.breakGames} ` +
        `(${(100 * agg.breakAndRunRate).toFixed(1)}%) | ` +
        `avg shots ${(agg.shots / games).toFixed(1)} ` +
        `Human Model visits/game ${(agg.proVisits / games).toFixed(2)} ` +
        `first-visit pots/game ${(agg.firstVisitPots / games).toFixed(2)} ` +
        `safeties ${agg.safetyShots} banks ${agg.bankShots} ` +
        `kicks ${agg.kickShots} combos ${agg.comboShots} | ` +
        `plan avg ${agg.avgPlanMs.toFixed(1)}ms ` +
        `max ${agg.planMaxMs.toFixed(1)}ms`);
}
sim.dispose();
if (jsonPath) fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2));
