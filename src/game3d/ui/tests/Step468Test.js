import fs from "node:fs";
import { BALL_RETURN } from "../../balls/BallReturn.js";
import { BALL_RADIUS as R } from "../../physics/PhysicsConstants.js";
import { PRACTICE_LEVELS, practiceTag } from "../../practice/practiceLevels.js";
import {
    ADAPTIVE_MODELS, createAdaptiveStore, recordAdaptiveMatch,
    freshAdaptiveState
} from "../../practice/adaptivePractice.js";
import { tuningFor } from "../../practice/PracticeAI.js";
const read = (r) => fs.readFileSync(new URL(r, import.meta.url), "utf8");
let p = 0, f = 0;
const c = (n, ok) => { ok ? p++ : f++; console.log((ok ? "PASS " : "FAIL ") + n); };

// --- Board: top/foot rail trough inside camera fitted extent ---
// Fitted half-extent along table = (9.6+2*0.5+0.2)/2 = 5.4 (safe area).
const z = -(4.8 + BALL_RETURN.RAIL_INSET);
c("rail ball line inside fitted extent phone+PC", Math.abs(z) + R < 5.4);
c("rail clear of cushion nose", Math.abs(z) - R > 4.8);
c("channel inside outer edge", Math.abs(z) + BALL_RETURN.CHANNEL_HALF <= 5.4);
c("collected ball top above rail surface",
    BALL_RETURN.FLOOR_Y + 2 * R > BALL_RETURN.LEDGE_TOP);
c("visual on in live game", read("../../main3d.js").includes("visual: true"));

// --- 3 adaptive models 40:60 / 30:70 / 10:90 ---
c("three adaptive models targets",
    ADAPTIVE_MODELS.ADAPTIVE_40.humanTarget === 0.40 &&
    ADAPTIVE_MODELS.ADAPTIVE_30.humanTarget === 0.30 &&
    ADAPTIVE_MODELS.ADAPTIVE_10.humanTarget === 0.10);
c("picker lists adaptive labels",
    ["One USDT 40/60", "Two USDT 30/70", "Higher USDT 10/90"]
        .every((l) => PRACTICE_LEVELS.some((x) => x.label === l)));
c("tag discloses practice", practiceTag("ADAPTIVE_30") === "PRACTICE · Two USDT 30/70");

// Re-evaluate each match: human above target -> stronger next.
{
    let s = freshAdaptiveState("ADAPTIVE_30");
    let r;
    for (let i = 0; i < 10; i++) { r = recordAdaptiveMatch(s, "ADAPTIVE_30", true); s = r.state; }
    c("human 10-0 vs 30:70 -> computer stronger, bounded",
        s.skill > 1.0 && s.skill <= 1.45 && r.totalRatio === 1);
    let s2 = freshAdaptiveState("ADAPTIVE_30");
    for (let i = 0; i < 10; i++) { r = recordAdaptiveMatch(s2, "ADAPTIVE_30", false); s2 = r.state; }
    c("human 0-10 vs 30:70 -> computer easier next",
        r.direction === "easier" && s2.skill < 1.0 && r.totalRatio === 0);
    // At target ratio skill roughly holds.
    let s3 = freshAdaptiveState("ADAPTIVE_40");
    for (let i = 0; i < 10; i++) {
        r = recordAdaptiveMatch(s3, "ADAPTIVE_40", [0,2,5,7].includes(i)); s3 = r.state;
    }
    c("human 4-6 = 40:60 target -> skill near start",
        Math.abs(s3.skill - 0.78) < 0.06 && r.totalRatio === 0.4);
    // One match step bounded (Step469: measured after the
    // opening, streak-free; first-win transition may jump).
    const one = recordAdaptiveMatch(
        { matches: 4, humanWins: 1, humanStreak: 0,
          computerStreak: 1, skill: 1.27 }, "ADAPTIVE_10", true);
    c("one match bounded step", Math.abs(one.skillAfter - one.skillBefore) <= 0.18);
}
// Persistence round-trip with injected storage.
{
    const mem = new Map();
    const store = createAdaptiveStore({
        getItem: (k) => mem.get(k) ?? null,
        setItem: (k, v) => mem.set(k, v)
    });
    store.record("ADAPTIVE_10", false);
    const again = createAdaptiveStore({
        getItem: (k) => mem.get(k) ?? null, setItem: () => {}
    });
    c("total ratio persists on device",
        again.load("ADAPTIVE_10").matches === 1 &&
        again.summary("ADAPTIVE_10").includes("You 10 : Computer 90"));
}
// Skill -> tuning monotonic, 10:90 stronger than Hard, never exact.
c("tuning monotonic + never exact",
    tuningFor("ADAPTIVE_40", 0.78).aimSigmaDeg >
    tuningFor("ADAPTIVE_30", 1.0).aimSigmaDeg &&
    tuningFor("ADAPTIVE_10", 1.27).aimSigmaDeg <
    tuningFor("MODEL_HARD").aimSigmaDeg &&
    tuningFor("ADAPTIVE_10", 1.45).aimSigmaDeg > 0 &&
    tuningFor("ADAPTIVE_10", 1.45).aimSigmaDeg <
    tuningFor("ADAPTIVE_10", 1.3).aimSigmaDeg);
c("match records + threads skill",
    read("../../practice/PracticeMatch.js").includes("adaptiveStore().record") &&
    read("../../practice/PracticeMatch.js").includes("adaptiveSkill: this.adaptiveSkill"));
console.log(`Step468: ${p} passed, ${f} failed`);
process.exit(f ? 1 : 0);
