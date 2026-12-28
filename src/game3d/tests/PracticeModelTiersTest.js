// Practice computer levels (2026-12-18; Step446C Sir):
// Easy/Medium/Hard + Human Model (Step455G), caption
// "Practice vs the computer", win targets 30/50/70.
// Pins: labels honest (computer, never human), tuning
// ordered, planShot per level, no server/money import.
// Run: node src/game3d/tests/PracticeModelTiersTest.js
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
    PRACTICE_LEVEL, PRACTICE_LEVELS, MODEL_LEVELS,
    isModelLevel, computerName, practiceTag, practiceLevel
} from "../practice/practiceLevels.js";
import { LEVEL_TUNING, tuningFor, planShot, execute, bankCandidates }
    from "../practice/PracticeAI.js";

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

check("M1 Easy/Medium/Hard/Human Model, in picker order",
    MODEL_LEVELS.map((l) => l.label).join(",") ===
    "Easy,Medium,Hard" &&
    PRACTICE_LEVELS.map((l) => l.label).join(",") ===
    "Easy,Medium,Hard,Human Model");
check("M2 Human Model visible, disclosed computer not human",
    PRACTICE_LEVELS.some((l) => l.id === "PRO") &&
    practiceLevel("PRO")?.hidden === false &&
    practiceLevel("PRO")?.label === "Human Model" &&
    tuningFor("PRO").aimSigmaDeg === 0 &&
    /never a human opponent/.test(practiceLevel("PRO").description) &&
    /Practice vs the computer/.test(practiceLevel("PRO").description));
check("M3 opponent named COMPUTER, level on tag line",
    computerName("MODEL_HARD") === "COMPUTER" &&
    computerName("PRO") === "COMPUTER" &&
    practiceTag("MODEL_EASY") === "PRACTICE · Easy");
check("M4 descriptions say free practice only",
    MODEL_LEVELS.every((l) => /Free practice only/.test(l.description)));
check("M5 error ordered Easy > Medium > Hard > 0 (30/50/70)",
    tuningFor("MODEL_EASY").aimSigmaDeg >
    tuningFor("MODEL_MEDIUM").aimSigmaDeg &&
    tuningFor("MODEL_MEDIUM").aimSigmaDeg >
    tuningFor("MODEL_HARD").aimSigmaDeg &&
    tuningFor("MODEL_HARD").aimSigmaDeg > 0);
check("M6 selection human-like: loose/plain, best/plain, Hard plans",
    LEVEL_TUNING.MODEL_EASY.pick === "loose" &&
    LEVEL_TUNING.MODEL_EASY.planning === "plain" &&
    !LEVEL_TUNING.MODEL_EASY.position &&
    LEVEL_TUNING.MODEL_MEDIUM.pick === "best" &&
    LEVEL_TUNING.MODEL_MEDIUM.planning === "plain" &&
    LEVEL_TUNING.MODEL_MEDIUM.scratch &&
    LEVEL_TUNING.MODEL_HARD.planning === "pro" &&
    LEVEL_TUNING.MODEL_HARD.position);
check("M7 isModelLevel / practiceLevel resolve",
    isModelLevel("MODEL_MEDIUM") && !isModelLevel("PRO") &&
    practiceLevel("MODEL_HARD")?.label === "Hard");

const table = {
    cue: { x: 0, z: -1 },
    balls: [{ number: 1, x: 0.4, z: 1.2 }, { number: 8, x: -1, z: 2.5 }],
    targets: [1], group: "SOLIDS", isBreak: false,
    eightOn: false, ballInHand: false, zone: "ANYWHERE"
};
for (const level of MODEL_LEVELS) {
    const plan = planShot(table, { level: level.id, random: seeded(7) });
    check(`M8 ${level.id} plans a called shot`,
        plan && plan.calledPocket !== null && plan.direction &&
        Math.hypot(plan.direction.x, plan.direction.z) > 0.99);
}
{
    const plan = planShot(table, { level: "MODEL_HARD", random: seeded(3) });
    const played = execute(plan, { level: "MODEL_HARD", random: seeded(9) });
    check("M9 Hard hand has small real error, Pro exact",
        Math.hypot(played.direction.x - plan.direction.x,
            played.direction.z - plan.direction.z) < 0.05 &&
        execute(plan, { level: "PRO", random: seeded(9) })
            .direction.x === plan.direction.x);
}
check("M10 practice isolation: no server/money/network import",
    !/from\s+["'][^"']*(server|wallet|matchmaking|socket)/.test(
        read("../practice/PracticeAI.js") +
        read("../practice/practiceLevels.js")));
// Step446C: caption exact on the practice page;
// Free/Unranked + no-USDT copy kept in the popup fallback.
check("M11 caption exact, free/no prize copy kept",
    /Practice vs the computer/.test(
        read("../practice/practiceLevels.js")) &&
    /Free · Unranked/.test(read("../ui/ProtoPopupScreens.js")) &&
    /No USDT in, none out/.test(read("../ui/ProtoPopupScreens.js")));

{
    const banks = bankCandidates(table, table.cue.x, table.cue.z,
        { sigmaDeg: 0.05 });
    check("M12 feasible banks only, no spin deviation",
        banks.every((b) => b.trick === "BANK" &&
            b.cushion && b.englishX === 0 && b.chance > 0.30),
        `${banks.length} banks`);
    check("M13 trick preference Hard; banks in strongest search",
        /trickBonus: level === PRACTICE_LEVEL.MODEL_HARD/.test(
            read("../practice/PracticeAI.js")) &&
        /strongestOn = strongest && level === PRACTICE_LEVEL.PRO/
            .test(read("../practice/PracticeAI.js")));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
