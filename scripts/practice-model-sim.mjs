// Practice MODEL tier calibration (2026-12-18).
// Analytic full-game simulation: random scattered tables, groups
// assigned, MODEL tier vs a MEDIUM baseline bot ("average player":
// sigma 0.5deg, plain best-chance choice). MODEL uses the real
// planShotPro candidate + its tuning sigma via simulateOneShot.
// Approximation: missed object balls stay put; scratch gives the
// opponent a centre-table cue ball. Report measured rates only.
// Usage: node scripts/practice-model-sim.mjs [gamesPerTier]
import {
    potCandidates, bankCandidates, simulateOneShot, planShot, tuningFor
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

const SOLIDS = [1, 2, 3, 4, 5, 6, 7];
const STRIPES = [9, 10, 11, 12, 13, 14, 15];

function newGame(random) {
    const balls = [];
    for (const n of [...SOLIDS, 8, ...STRIPES]) {
        let x, z, ok;
        do {
            x = (random() * 2 - 1) * 1.9;
            z = (random() * 2 - 1) * 3.9;
            ok = balls.every((b) => Math.hypot(b.x - x, b.z - z) > 0.35);
        } while (!ok);
        balls.push({ number: n, x, z });
    }
    return { balls, cue: { x: 0, z: -2.5 } };
}

function targetsFor(balls, group) {
    const mine = group.filter((n) => balls.some((b) => b.number === n));
    return mine.length ? mine : [8];
}

const stats = { modelShots: 0, trickShots: 0 };
function playGame(modelLevel, random, modelBreaks) {
    const { balls, cue } = newGame(random);
    const state = { balls, cue };
    const groups = [SOLIDS, STRIPES]; // 0 = model, 1 = baseline
    let turn = modelBreaks ? 0 : 1;
    for (let shot = 0; shot < 300; shot += 1) {
        const group = groups[turn];
        const targets = targetsFor(state.balls, group);
        const table = {
            cue: state.cue, balls: state.balls, targets,
            group: turn === 0 ? "SOLIDS" : "STRIPES",
            isBreak: false, eightOn: targets[0] === 8,
            ballInHand: false, zone: "ANYWHERE"
        };
        let candidate = null;
        let sigma;
        if (turn === 0) {
            sigma = tuningFor(modelLevel).aimSigmaDeg;
            const plan = planShot(table, { level: modelLevel, random });
            stats.modelShots += 1;
            if (plan.trick) stats.trickShots += 1;
            if (plan.kind === "POT") {
                const pool = plan.trick
                    ? bankCandidates(table, state.cue.x, state.cue.z,
                        { sigmaDeg: Math.max(sigma, 0.05), targets })
                    : potCandidates(table, state.cue.x, state.cue.z,
                        { sigmaDeg: Math.max(sigma, 0.05), throwComp: true, targets });
                candidate = pool.find((c) => c.number === plan.number &&
                    c.pocket === plan.pocket &&
                    (!plan.trick || c.cushion === plan.cushion)) || null;
            }
        } else {
            sigma = 0.9;
            const cands = potCandidates(table, state.cue.x, state.cue.z,
                { sigmaDeg: sigma, throwComp: false, targets });
            cands.sort((a, b) => b.chance - a.chance);
            const pool = cands.slice(0, 4);
            candidate = pool.length
                ? pool[Math.floor(random() * pool.length)] : null;
        }
        if (!candidate) { // no pot on: turn passes, cue drifts
            state.cue = { x: (random() * 2 - 1) * 1.5, z: (random() * 2 - 1) * 3 };
            turn = 1 - turn;
            continue;
        }
        const res = simulateOneShot(table, candidate, random, sigma);
        state.cue = res.end;
        if (res.potted) {
            state.balls = state.balls.filter((b) => b.number !== candidate.number);
            if (candidate.number === 8) {
                return res.scratched ? 1 - turn : turn;
            }
            if (res.scratched) {
                state.cue = { x: 0, z: 0 };
                turn = 1 - turn;
            }
        } else {
            if (res.scratched) state.cue = { x: 0, z: 0 };
            turn = 1 - turn;
        }
    }
    // Unfinished: whoever cleared more of their group wins.
    const left = groups.map((g) => targetsFor(state.balls, g).length);
    return left[0] <= left[1] ? 0 : 1;
}

const games = Number(process.argv[2] || 200);
for (const level of [PRACTICE_LEVEL.MODEL_EASY,
    PRACTICE_LEVEL.MODEL_MEDIUM, PRACTICE_LEVEL.MODEL_HARD]) {
    const random = seeded(20261218);
    let wins = 0;
    for (let i = 0; i < games; i += 1) {
        if (playGame(level, random, i % 2 === 0) === 0) wins += 1;
    }
    console.log(`${level}: ${wins}/${games} = ${(100 * wins / games).toFixed(1)}% vs average-player proxy` +
        ` | trick shots ${stats.trickShots}/${stats.modelShots}` +
        ` = ${(100 * stats.trickShots / Math.max(1, stats.modelShots)).toFixed(1)}% of model shots`);
    stats.modelShots = 0; stats.trickShots = 0;
}
