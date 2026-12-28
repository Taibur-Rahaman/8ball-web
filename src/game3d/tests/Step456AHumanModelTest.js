// Step456A: strongest Practice level renamed exactly
// "Human Model" (Sir, 28 Dec 2026 cycle24). Caption
// everywhere exactly "Practice vs the computer"; the
// opponent is disclosed as the computer, never a human
// opponent, never paid. Easy/Medium/Hard 30/50/70 kept.
// Run-out search: branching chain, cluster-first premium,
// kick-pot for blocked balls, human think/approach timing.
// Run: node src/game3d/tests/Step456AHumanModelTest.js
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
    PRACTICE_CAPTION, PRACTICE_LEVELS, PRACTICE_WIN_TARGET,
    computerName, practiceLevel, practiceTag
} from "../practice/practiceLevels.js";
import {
    planShot, execute, kickPotCandidates, humanTiming,
    tuningFor
} from "../practice/PracticeAI.js";
import { humanAimTiming, CALL_PREVIEW_MS, BOT_FIRE_MARGIN_MS }
    from "../practice/PracticeMatch.js";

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

check("A1 picker Easy/Medium/Hard/Human Model exact",
    PRACTICE_LEVELS.map((l) => l.label).join(",") ===
        "Easy,Medium,Hard,Human Model" &&
    practiceLevel("PRO").label === "Human Model" &&
    practiceTag("PRO") === "PRACTICE · Human Model");
check("A2 caption exact, seat COMPUTER, never human/paid",
    PRACTICE_CAPTION === "Practice vs the computer" &&
    computerName("PRO") === "COMPUTER" &&
    /Practice vs the computer/.test(
        practiceLevel("PRO").description) &&
    /never a human opponent/.test(
        practiceLevel("PRO").description) &&
    /never paid/.test(practiceLevel("PRO").description) &&
    practiceLevel("PRO").winTarget === null);
check("A3 Easy/Medium/Hard 30/50/70 + tuning kept",
    PRACTICE_WIN_TARGET.MODEL_EASY === 0.30 &&
    PRACTICE_WIN_TARGET.MODEL_MEDIUM === 0.50 &&
    PRACTICE_WIN_TARGET.MODEL_HARD === 0.70 &&
    tuningFor("MODEL_EASY").aimSigmaDeg === 1.45 &&
    tuningFor("MODEL_MEDIUM").aimSigmaDeg === 0.96 &&
    tuningFor("MODEL_HARD").aimSigmaDeg === 0.52);
{
    // Every caption surface carries the exact caption and
    // no surface still says Impossible or a bare Pro level.
    const surfaces = [
        "../practice/practiceLevels.js",
        "../ui/LobbyView.js", "../ui/HomeView.js",
        "../ui/ProtoPopupScreens.js",
        "../ui/MissingPages223Lazy.js",
        "../ui/MissingScreens.js", "../ui/MissingScreensLazy.js"
    ].map(read).join("\n");
    const captions = surfaces.match(
            /["`]Practice vs[^"`]*/g) || [];
    check("A4 caption exact on every surface, no Impossible",
        captions.length >= 6 &&
        captions.every((c) =>
            c.slice(1).startsWith("Practice vs the computer")) &&
        !/Impossible/.test(surfaces) &&
        !/label: "Pro"/.test(surfaces),
        captions.join(" | "));
    const hud = read("../ui/GameplayHUD.js");
    const lobby = read("../ui/LobbyView.js");
    check("A5 HUD/lobby keep 'Human Model' verbatim",
        !/levelWord[\s\S]{0,200}toLowerCase/.test(hud) &&
        hud.includes("TRY THE ${practice.nextLevelLabel} LEVEL") &&
        lobby.includes(
            "`Practice vs the computer, ${level.label}`"));
}

// ---- run-out search ----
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
    check("A6 Human Model run-out plan + chain + human timing",
        plan.kind === "POT" && plan.pro &&
        plan.pro.runOutProb > 0.5 && plan.human &&
        plan.human.thinkMs >= 700);
    const played = execute(plan, { level: "PRO",
        random: seeded(9) });
    check("A7 hand exact, presentation never moves shot",
        played.direction.x === plan.direction.x &&
        played.power === plan.power);
    const plain = planShot(open, { level: "PRO",
        random: seeded(5) });
    const hard = planShot(open, { level: "MODEL_HARD",
        random: seeded(5), strongest: true });
    check("A8 gate: strongest only disclosed Practice PRO",
        !plain.human && !hard.human &&
        !(hard.pro && "runOutProb" in hard.pro));
}
{
    // Blocked direct ball: kick-pot candidates exist and
    // carry cushion/arrival geometry.
    const blocked = {
        cue: { x: -1.5, z: -3 },
        balls: [
            { number: 1, x: -1, z: 3.8 },
            { number: 9, x: -1.25, z: 0.4 },
            { number: 8, x: 1.8, z: -3.5 }
        ],
        targets: [1], group: "SOLIDS", isBreak: false,
        eightOn: false, ballsRemaining: 1,
        oppBallsRemaining: 1
    };
    const kicks = kickPotCandidates(blocked, -1.5, -3,
        { targets: [1], balls: blocked.balls });
    check("A9 kick-pot candidate for blocked ball",
        kicks.length > 0 &&
        kicks.every((k) => k.trick === "KICK" && k.cushion &&
            k.arrivalDir && k.ghost && k.chance <= 0.34),
        JSON.stringify(kicks[0] || null));
    const ai = read("../practice/PracticeAI.js");
    check("A10 branching chain + cluster-first in search",
        /branching rollout/.test(ai) &&
        /cluster-first ordering/.test(ai) &&
        /kickPotCandidates\(rest/.test(ai));
}

// ---- human presentation timing ----
{
    const routine = humanAimTiming(
        humanTiming({ difficulty: 0, random: seeded(1) }));
    const hard = humanAimTiming(
        humanTiming({ difficulty: 1, random: seeded(1) }));
    check("A11 hard decisions think longer, preview floor kept",
        hard.pauseMs > routine.pauseMs &&
        hard.totalMs > routine.totalMs &&
        routine.totalMs >= CALL_PREVIEW_MS +
            BOT_FIRE_MARGIN_MS &&
        hard.totalMs >= CALL_PREVIEW_MS + BOT_FIRE_MARGIN_MS,
        `${routine.totalMs} ${hard.totalMs}`);
    const match = read("../practice/PracticeMatch.js");
    check("A12 approach drift + two-stage settle to exact",
        /covered = 0\.3/.test(match) &&
        /Math\.sin\(k \* Math\.PI \* 5\)/.test(match) &&
        /g\.aim\.setAngle\(Math\.atan2\(shot\.direction\.x/
            .test(match));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
