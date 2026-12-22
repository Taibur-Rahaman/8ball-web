// Practice MODEL tiers (2026-12-18): three labelled training
// models, practice only. Pins: labels honest (MODEL, never
// human), tuning ordered easy>medium>hard error, HARD exact,
// planShot works per tier, no server/money import path.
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

check("M1 three MODEL tiers in lobby order",
    MODEL_LEVELS.map((l) => l.label).join(",") ===
    "MODEL EASY,MODEL MEDIUM,MODEL HARD");
check("M2 PRO kept, honest label (not human)",
    PRACTICE_LEVELS.some((l) => l.id === "PRO" && l.label === "PRO") &&
    !PRACTICE_LEVELS.some((l) => /^human/i.test(l.label)));
check("M3 opponent named MODEL on table for model tiers",
    computerName("MODEL_HARD") === "MODEL HARD" &&
    computerName("PRO") === "COMPUTER" &&
    practiceTag("MODEL_EASY") === "PRACTICE · MODEL EASY");
check("M4 descriptions say free practice only",
    MODEL_LEVELS.every((l) => /Free practice only/.test(l.description)));
check("M5 error ordered easy > medium > hard = 0",
    tuningFor("MODEL_EASY").aimSigmaDeg >
    tuningFor("MODEL_MEDIUM").aimSigmaDeg &&
    tuningFor("MODEL_MEDIUM").aimSigmaDeg > 0 &&
    tuningFor("MODEL_HARD").aimSigmaDeg === 0 &&
    tuningFor("MODEL_HARD").powerSigma === 0);
check("M6 all tiers throw/scratch/position aware, best pick",
    MODEL_LEVELS.every((l) => {
        const t = LEVEL_TUNING[l.id];
        return t.throw && t.scratch && t.position && t.pick === "best";
    }));
check("M7 isModelLevel / practiceLevel resolve",
    isModelLevel("MODEL_MEDIUM") && !isModelLevel("PRO") &&
    practiceLevel("MODEL_HARD")?.label === "MODEL HARD");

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
    check("M9 MODEL HARD hand is exact (no intentional error)",
        played.direction.x === plan.direction.x &&
        played.direction.z === plan.direction.z &&
        played.power === plan.power);
}
check("M10 practice isolation: no server/money/network import",
    !/from\s+["'][^"']*(server|wallet|matchmaking|socket)/.test(
        read("../practice/PracticeAI.js") +
        read("../practice/practiceLevels.js")));
// RE-BASELINED 2026-12-20 (batch A FinalPractice):
// VS THE MODEL + Free/Unranked + no-USDT copy.
// Step 275: practice body moved to ProtoPopupScreens.js.
check("M11 UI practice popup labelled MODEL, free/no prize copy kept",
    /VS THE MODEL/.test(read("../ui/ProtoPopupScreens.js")) &&
    /Free · Unranked/.test(read("../ui/ProtoPopupScreens.js")) &&
    /No USDT in, none out/.test(read("../ui/ProtoPopupScreens.js")));

{
    const banks = bankCandidates(table, table.cue.x, table.cue.z,
        { sigmaDeg: 0.05 });
    check("M12 feasible banks only, no spin deviation",
        banks.every((b) => b.trick === "BANK" &&
            b.cushion && b.englishX === 0 && b.chance > 0.30),
        `${banks.length} banks`);
    check("M13 trick preference wired only for MODEL MEDIUM/HARD",
        /trickBonus: level === PRACTICE_LEVEL.MODEL_HARD/.test(
            read("../practice/PracticeAI.js")));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
