// Step455G: strongest Practice computer ("Human Model").
// Sir 28 Dec 2026: visible in Practice, honestly labelled
// "Practice vs the computer", human-like timing/cue
// movement, run-out planning from the first visit, break
// included. Never a human claim, never money/matchmaking.
// Easy/Medium/Hard 30/50/70 unchanged.
// Run: node src/game3d/tests/Step455GStrongestPracticeTest.js
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
    PRACTICE_CAPTION, PRACTICE_LEVELS, MODEL_LEVELS,
    PRACTICE_WIN_TARGET, computerName, practiceLevel,
    practiceTag
} from "../practice/practiceLevels.js";
import {
    LEVEL_TUNING, tuningFor, planShot, execute,
    planPlacement, strongestPot, strongestSafety,
    humanTiming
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

// ---- visible, honest labelling ----
check("G1 picker Easy/Medium/Hard/Human Model, caption exact",
    PRACTICE_LEVELS.map((l) => l.label).join(",") ===
        "Easy,Medium,Hard,Human Model" &&
    PRACTICE_CAPTION === "Practice vs the computer" &&
    practiceTag("PRO") === "PRACTICE · Human Model");
check("G2 opponent is COMPUTER, never human, free practice",
    computerName("PRO") === "COMPUTER" &&
    practiceLevel("PRO").hidden === false &&
    /computer/i.test(practiceLevel("PRO").description) &&
    /Free practice only/.test(practiceLevel("PRO").description) &&
    PRACTICE_LEVELS.filter((l) => /human/i.test(l.label))
        .every((l) => l.label === "Human Model") &&
    /never a human opponent/.test(practiceLevel("PRO").description));
check("G3 Easy/Medium/Hard targets + tuning unchanged",
    PRACTICE_WIN_TARGET.MODEL_EASY === 0.30 &&
    PRACTICE_WIN_TARGET.MODEL_MEDIUM === 0.50 &&
    PRACTICE_WIN_TARGET.MODEL_HARD === 0.70 &&
    MODEL_LEVELS.length === 3 &&
    tuningFor("MODEL_EASY").aimSigmaDeg === 1.45 &&
    tuningFor("MODEL_MEDIUM").aimSigmaDeg === 0.96 &&
    tuningFor("MODEL_HARD").aimSigmaDeg === 0.52 &&
    tuningFor("PRO").aimSigmaDeg === 0 &&
    practiceLevel("PRO").winTarget === null);

// ---- strongest gate: disclosed practice only ----
const ai = read("../practice/PracticeAI.js");
const match = read("../practice/PracticeMatch.js");
check("G4 strongest only via PracticeMatch at PRO",
    /strongest: this\.level === "PRO"/.test(match) &&
    /strongestOn = strongest && level === PRACTICE_LEVEL\.PRO/
        .test(ai) &&
    !/from\s+["'][^"']*(server|wallet|matchmaking|socket)/
        .test(ai));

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
    check("G5 strongest plans run-out pot with chain + human timing",
        plan.kind === "POT" && plan.pro &&
        Number.isFinite(plan.pro.runOutProb) &&
        Number.isFinite(plan.pro.chainProb) &&
        plan.human && plan.human.sweepMs >= 420 &&
        plan.human.holdMs >= 240 && plan.human.wobbleDeg > 0,
        JSON.stringify(plan.pro));
    const plain = planShot(open, { level: "PRO",
        random: seeded(5) });
    check("G6 plain PRO (no strongest flag) unchanged: no human/run-out",
        !plain.human && !(plain.pro && "runOutProb" in plain.pro));
    const hard = planShot(open, { level: "MODEL_HARD",
        random: seeded(5), strongest: true });
    check("G7 strongest flag ignored for Hard (targets safe)",
        !(hard.pro && "runOutProb" in hard.pro) && !hard.human);
    const played = execute(plan, { level: "PRO",
        random: seeded(9) });
    check("G8 hand exact: timing/wobble never move the shot",
        played.direction.x === plan.direction.x &&
        played.direction.z === plan.direction.z &&
        played.power === plan.power);
}

// ---- safety when snookered / no pot ----
{
    const snookered = {
        cue: { x: 0, z: -1 },
        balls: [
            { number: 1, x: 0, z: 2 },
            { number: 9, x: 0, z: 0.5 },
            { number: 10, x: 0.3, z: 0.5 },
            { number: 11, x: -0.3, z: 0.5 },
            { number: 8, x: 1.5, z: 3 }
        ],
        targets: [1], group: "SOLIDS", isBreak: false,
        eightOn: false, ballInHand: false, zone: "ANYWHERE",
        ballsRemaining: 1, oppBallsRemaining: 3
    };
    const plan = planShot(snookered, { level: "PRO",
        random: seeded(3), strongest: true });
    check("G9 snookered: searched safety/kick-pot, not blind",
        (plan.kind === "SAFETY" ||
            (plan.kind === "POT" && plan.trick === "KICK")) &&
        plan.number === 1 &&
        plan.calledPocket !== null && plan.human,
        JSON.stringify(plan));
    check("G10 safety search returns legal-shaped plan or null",
        strongestSafety(open) === null ||
        strongestSafety(open).kind === "SAFETY");
}

// ---- break recipe + placement ----
{
    const brk = {
        cue: { x: 0, z: 2.4 },
        balls: [{ number: 1, x: 0, z: -2.4 }],
        targets: [1], group: "NONE", isBreak: true,
        eightOn: false
    };
    const plan = planShot(brk, { level: "PRO",
        random: seeded(3), strongest: true });
    const plain = planShot(brk, { level: "PRO",
        random: seeded(3) });
    check("G11 strongest break: searched recipe, cut, human timing",
        plan.kind === "BREAK" && plan.power >= 0.95 &&
        Math.abs(plan.direction.x) > 0.001 && plan.human &&
        plain.power === 0.95 && plain.direction.x === 0);
    const spot = planPlacement({ ...open, ballInHand: true },
        { level: "PRO", random: seeded(2), strongest: true });
    check("G12 ball-in-hand placement opens a pot",
        spot && strongestPot({ ...open, cue: spot }) !== null);
}

// ---- human timing shape ----
{
    const easy = humanTiming({ difficulty: 0, random: seeded(1) });
    const hardT = humanTiming({ difficulty: 1, random: seeded(1) });
    check("G13 harder shots get longer look/sweep/hold",
        hardT.thinkMs > easy.thinkMs &&
        hardT.sweepMs > easy.sweepMs &&
        hardT.holdMs > easy.holdMs &&
        easy.thinkMs >= 700 && hardT.sweepMs <= 1250);
    check("G14 PracticeMatch wobble settles to exact angle",
        /settle = wobble/.test(match) &&
        /\(1 - k\) \* \(1 - k\)/.test(match) &&
        /g\.aim\.setAngle\(Math\.atan2\(shot\.direction\.x/
            .test(match));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
