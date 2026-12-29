import fs from "node:fs";
import {
    ADAPTIVE_OPENING_SKILL, computerStreakAllowance,
    createAdaptiveStore, freshAdaptiveState, recordAdaptiveMatch,
    skillForNextMatch
} from "../../practice/adaptivePractice.js";
import { tuningFor } from "../../practice/PracticeAI.js";
import { proCuePresentation } from "../../practice/PracticeMatch.js";
const read = (r) => fs.readFileSync(new URL(r, import.meta.url), "utf8");
let p = 0, f = 0;
const c = (n, ok) => { ok ? p++ : f++; console.log((ok ? "PASS " : "FAIL ") + n); };
const run = (id, seq) => {
    let s = freshAdaptiveState(id), r;
    for (const w of seq) { r = recordAdaptiveMatch(s, id, w); s = r.state; }
    return { s, r };
};

// --- Opening warm-up: One USDT only ---
c("One USDT first match warm-up skill",
    skillForNextMatch(freshAdaptiveState("ADAPTIVE_40"), "ADAPTIVE_40")
        === ADAPTIVE_OPENING_SKILL);
c("Two/Higher ratio-only from match one (no warm-up)",
    skillForNextMatch(freshAdaptiveState("ADAPTIVE_30"), "ADAPTIVE_30") === 0.85 &&
    skillForNextMatch(freshAdaptiveState("ADAPTIVE_10"), "ADAPTIVE_10") === 1.15);
c("warm-up hand looser than Easy",
    tuningFor("ADAPTIVE_40", ADAPTIVE_OPENING_SKILL).aimSigmaDeg >
    tuningFor("ADAPTIVE_40", 0).aimSigmaDeg &&
    tuningFor("ADAPTIVE_40", ADAPTIVE_OPENING_SKILL).pick === "loose");
{
    // Lose the warm-up: still warm-up next (first win not yet).
    const { s, r } = run("ADAPTIVE_40", [false]);
    c("One USDT warm-up repeats until first human win",
        skillForNextMatch(s, "ADAPTIVE_40") === ADAPTIVE_OPENING_SKILL &&
        !r.openingTransition);
    // First human win: ratio control starts immediately,
    // skill jumps to ratio desired (above start: 1-0 > 40%).
    const w = run("ADAPTIVE_40", [true]);
    c("first human win -> AI ratio skill next match, no crawl",
        w.r.openingTransition && w.r.skillBefore === ADAPTIVE_OPENING_SKILL &&
        w.r.skillAfter > 0.68 && w.r.direction === "stronger");
    const w2 = run("ADAPTIVE_40", [false, true]);
    c("warm-up loss then win still transitions once",
        w2.r.openingTransition && w2.r.skillAfter > 0.5);
}

// --- Streak prevention: human 2+ in a row cut next match ---
{
    // Same total, different order: streak ending must be
    // stronger next than spread wins (Two USDT 30/70).
    const streak = run("ADAPTIVE_30", [false, false, true, true]);
    const spread = run("ADAPTIVE_30", [true, false, true, false]);
    c("human 2-streak -> stronger next than spread wins",
        streak.r.streakGuard === "human-streak" &&
        streak.s.skill > spread.s.skill);
    const three = run("ADAPTIVE_30", [true, true, true]);
    c("human 3-streak -> near-max strength, streak counted",
        three.s.humanStreak === 3 && three.s.skill >= 1.1);
    // One win alone is ratio only, no streak boost.
    const one = run("ADAPTIVE_30", [false, true]);
    c("single human win = ratio adjust, no streak guard",
        one.r.streakGuard === null && one.s.humanStreak === 1);
}

// --- Ratio maintained continuously, wins spread ---
{
    // 10 matches at exactly 3-7 (Two USDT): skill back near
    // start, not runaway either way.
    const seq = [false, true, false, false, true,
        false, false, true, false, false];
    const { s, r } = run("ADAPTIVE_30", seq);
    c("3-7 over 10 = 30:70 target -> skill near start",
        r.totalRatio === 0.3 && Math.abs(s.skill - 0.85) < 0.1);
    // Computer streak beyond ratio allowance eases back
    // (allowance 30/70 = 2, 10/90 = 9: long AI runs are
    // the Higher ratio itself, not eased early).
    c("computer streak allowance follows ratio",
        computerStreakAllowance("ADAPTIVE_40") === 2 &&
        computerStreakAllowance("ADAPTIVE_30") === 2 &&
        computerStreakAllowance("ADAPTIVE_10") === 9);
    const aiRun = run("ADAPTIVE_30", [true, false, false, false, false]);
    c("computer streak past allowance -> eases (spread wins)",
        aiRun.r.streakGuard === "computer-streak" &&
        aiRun.r.direction === "easier");
    const higher = run("ADAPTIVE_10", Array(6).fill(false));
    c("Higher: 6 computer wins in a row still ratio, no ease",
        higher.r.streakGuard === null && higher.s.skill >= 1.0);
}

// --- Persistence: streaks + opening survive sessions ---
{
    const mem = new Map();
    const io = { getItem: (k) => mem.get(k) ?? null,
        setItem: (k, v) => mem.set(k, v) };
    const store = createAdaptiveStore(io);
    store.record("ADAPTIVE_30", true);
    store.record("ADAPTIVE_30", true);
    const again = createAdaptiveStore(io);
    c("streak persists on device",
        again.load("ADAPTIVE_30").humanStreak === 2);
    c("picker discloses One warm-up only",
        again.summary("ADAPTIVE_40").includes("warm-up") &&
        !again.summary("ADAPTIVE_30").includes("warm-up"));
}
c("match starts at skillForNextMatch (opening wired)",
    read("../../practice/PracticeMatch.js")
        .includes("skillForNextMatch(adaptiveStore().load(level), level)"));
// --- Human-like cue movement, pro tricks, disclosed ---
{
    const warm = proCuePresentation("ADAPTIVE_40", -0.5,
        { kind: "POT", power: 0.5 }, () => 0.5);
    const pro = proCuePresentation("ADAPTIVE_10", 1.15,
        { kind: "POT", power: 0.8 }, () => 0.5);
    c("adaptive cue presentation: warm-up wobbly, pro tight",
        warm.wobbleDeg > pro.wobbleDeg && pro.wobbleDeg >= 0.35 &&
        warm.sweepMs >= 420 && pro.holdMs >= 240);
    c("feathering scales with power, plain levels none",
        pro.featherAmp > warm.featherAmp &&
        proCuePresentation("MODEL_HARD", null,
            { power: 0.5 }, () => 0.5) === null);
    const cue = read("../../gameplay/CueController3D.js");
    c("feather practice strokes settle, cancelled by stroke",
        cue.includes("setFeather(") &&
        cue.includes("this._feather = null;") &&
        read("../../practice/PracticeMatch.js")
            .includes("g.cue.setFeather(holdLeft / 1000"));
    c("pro trick bonus for strong adaptive, disclosed practice",
        read("../../practice/PracticeAI.js")
            .includes("Step469 pro tricks") &&
        read("../../practice/practiceLevels.js")
            .includes("Free practice only"));
}
console.log(`Step469: ${p} passed, ${f} failed`);
process.exit(f ? 1 : 0);
