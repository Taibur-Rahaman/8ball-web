// Step457A cycle25 batch A: Human Model run-out search.
// Strongest Practice level exactly "Human Model", caption
// exactly "Practice vs the computer", seat COMPUTER,
// disclosed computer never human/never paid, Easy/Medium/
// Hard 30/50/70 kept. Improvements: collision-aware cue
// finish with modelled cluster break-out, softer pace rung,
// bank/combo/kick for problem balls while insurance remains,
// per-ball chain value, wider branching search, cluster-
// break safety, pressure-aware human timing. Measured rates
// live in the Step457A summary; no 100% claim anywhere.
// Run: node src/game3d/tests/Step457AHumanModelTest.js
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
    PRACTICE_CAPTION, PRACTICE_LEVELS, PRACTICE_WIN_TARGET,
    computerName, practiceLevel, practiceTag
} from "../practice/practiceLevels.js";
import {
    planShot, execute, strongestPot, comboCandidates,
    humanTiming, tuningFor
} from "../practice/PracticeAI.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => fs.readFileSync(path.join(HERE, rel), "utf8");
let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name} ${detail}`); }
};
const seeded = (seed) => {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
};

check("B1 picker Easy/Medium/Hard/Human Model exact",
    PRACTICE_LEVELS.map((l) => l.label).join(",") ===
        "Easy,Medium,Hard,Human Model" &&
    practiceTag("PRO") === "PRACTICE · Human Model");
check("B2 caption exact, seat COMPUTER, never human/paid",
    PRACTICE_CAPTION === "Practice vs the computer" &&
    computerName("PRO") === "COMPUTER" &&
    /never a human opponent/.test(
        practiceLevel("PRO").description) &&
    /never paid/.test(practiceLevel("PRO").description) &&
    practiceLevel("PRO").winTarget === null &&
    !/100%/.test(practiceLevel("PRO").description));
check("B3 Easy/Medium/Hard 30/50/70 + tuning kept",
    PRACTICE_WIN_TARGET.MODEL_EASY === 0.30 &&
    PRACTICE_WIN_TARGET.MODEL_MEDIUM === 0.50 &&
    PRACTICE_WIN_TARGET.MODEL_HARD === 0.70 &&
    tuningFor("MODEL_EASY").aimSigmaDeg === 1.45 &&
    tuningFor("MODEL_MEDIUM").aimSigmaDeg === 0.96 &&
    tuningFor("MODEL_HARD").aimSigmaDeg === 0.52);

const open = {
    cue: { x: 0, z: -1 },
    balls: [
        { number: 1, x: 0.4, z: 1.2 },
        { number: 2, x: -0.8, z: 2.2 },
        { number: 8, x: -1, z: 3.4 },
        { number: 9, x: 1.4, z: 0.4 }
    ],
    targets: [1, 2], group: "SOLIDS", isBreak: false,
    eightOn: false, ballInHand: false, zone: "ANYWHERE",
    ballsRemaining: 2, oppBallsRemaining: 1
};
{
    const plan = planShot(open, { level: "PRO",
        random: seeded(5), strongest: true });
    check("B4 run-out plan, chain fields, no side spin",
        plan.kind === "POT" && plan.pro &&
        plan.pro.runOutProb > 0 &&
        Number.isFinite(plan.pro.chainProb) &&
        (plan.englishX || 0) === 0 && plan.human);
    const played = execute(plan, { level: "PRO",
        random: seeded(9) });
    check("B5 hand exact, presentation never moves shot",
        played.direction.x === plan.direction.x &&
        played.power === plan.power);
    const plain = planShot(open, { level: "PRO",
        random: seeded(5) });
    const hard = planShot(open, { level: "MODEL_HARD",
        random: seeded(5), strongest: true });
    check("B6 gate: strongest only disclosed Practice PRO",
        !plain.human && !hard.human &&
        !(hard.pro && "runOutProb" in hard.pro));
}
{
    // Modelled table rides on the chosen variant: balls the
    // cue ball would push are already moved for the chain.
    const pot = strongestPot(open);
    check("B7 variant carries modelled ballsAfter + end",
        pot && Array.isArray(pot.variant.ballsAfter) &&
        pot.variant.ballsAfter.length === open.balls.length - 1 &&
        Number.isFinite(pot.variant.end.x) &&
        Number.isFinite(pot.chainPerBall));
    const ai = read("../practice/PracticeAI.js");
    check("B8 collision model + break-out + softer rung",
        /modelCueCollision/.test(ai) &&
        /modelled break-out/.test(ai) &&
        /\[0\.95, 1, 1\.12, 1\.26, 1\.42\]/.test(ai) &&
        /chainPerBall/.test(ai) &&
        /problem-ball trick shots/.test(ai) &&
        /cluster-break safety/.test(ai));
}
{
    // Combo geometry: 1 into 2 into the top-left area pocket
    // line; combo candidates exist for a blocked ball.
    const comboTable = {
        cue: { x: 0, z: -2.5 },
        balls: [
            { number: 1, x: 0, z: 0.5 },
            { number: 2, x: -0.55, z: 2.6 },
            { number: 8, x: 1.6, z: -3.4 },
            { number: 9, x: 1.5, z: 1.5 }
        ],
        targets: [1, 2], group: "SOLIDS", isBreak: false,
        eightOn: false, ballsRemaining: 2,
        oppBallsRemaining: 1
    };
    const combos = comboCandidates(comboTable, 0, -2.5,
        { targets: [2], balls: comboTable.balls });
    check("B9 combo candidate for problem ball",
        combos.length > 0 &&
        combos.every((c) => c.trick === "COMBO" &&
            c.number === 2 && c.comboVia === 1),
        JSON.stringify(combos[0] || null));
}
{
    // Pressure timing: 8-ball look longer than routine ball,
    // same seed; timing only.
    const eightTable = {
        cue: { x: 0, z: -1 },
        balls: [
            { number: 8, x: 0.4, z: 1.2 },
            { number: 9, x: 1.4, z: 0.4 }
        ],
        targets: [8], group: "SOLIDS", isBreak: false,
        eightOn: true, ballsRemaining: 0,
        oppBallsRemaining: 1
    };
    const eightPlan = planShot(eightTable, { level: "PRO",
        random: seeded(3), strongest: true });
    const routine = humanTiming({ difficulty: 0.1,
        kind: "POT", random: seeded(3) });
    check("B10 8-ball pressure think time, exact hand",
        eightPlan.kind === "POT" && eightPlan.number === 8 &&
        eightPlan.human.thinkMs > routine.thinkMs &&
        execute(eightPlan, { level: "PRO",
            random: seeded(1) }).power === eightPlan.power,
        `${eightPlan.human?.thinkMs} vs ${routine.thinkMs}`);
}
{
    // No pot on: searched safety, still disclosed practice.
    const snookered = {
        cue: { x: -1.7, z: -3.6 },
        balls: [
            { number: 1, x: 1.7, z: 3.6 },
            { number: 9, x: 0, z: 0 },
            { number: 10, x: 0.3, z: 0.3 },
            { number: 8, x: -1.7, z: 3.6 }
        ],
        targets: [1], group: "SOLIDS", isBreak: false,
        eightOn: false, ballsRemaining: 1,
        oppBallsRemaining: 2
    };
    const plan = planShot(snookered, { level: "PRO",
        random: seeded(7), strongest: true });
    check("B11 safety/kick when no pot, human timing",
        (plan.kind === "SAFETY" || plan.kind === "BLIND") &&
        plan.human && plan.human.thinkMs >= 700,
        JSON.stringify(plan.kind));
    const sim = read("../../../scripts/practice-pro-sim.mjs");
    check("B12 sim reports measured only, no 100% claim",
        /never a claimed 100%/.test(sim) &&
        /firstVisitRunOut/.test(sim));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
