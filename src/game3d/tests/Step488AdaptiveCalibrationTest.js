// Step488: Higher 10/90 calibration. Audit (30 Dec): skill
// 1.15 -> human ~23%, skill 1.30 (old ceiling) -> ~9.5%,
// ceiling saturated, computer-streak easing was a cliff.
// Fix: anchors One ~0.78 / Two ~1.00 / Higher ~1.27,
// ceiling/headroom to 1.45 with tuning extrapolated (never
// exact), cumulative indefinite integral controller, smooth
// computer-streak easing, harder human-streak guard, and
// no Higher first-win (warm-up stays One USDT only).
import {
    ADAPTIVE_MODELS, ADAPTIVE_OPENING_SKILL,
    ADAPTIVE_SKILL_CEILING, computerStreakEase,
    createAdaptiveStore, freshAdaptiveState,
    humanStreakBoost, recordAdaptiveMatch, skillForNextMatch
} from "../practice/adaptivePractice.js";
import { tuningFor } from "../practice/PracticeAI.js";

let p = 0, f = 0;
const c = (n, ok) => { ok ? p++ : f++; console.log((ok ? "PASS " : "FAIL ") + n); };
const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;
const run = (id, seq, s = freshAdaptiveState(id)) => {
    let r;
    for (const w of seq) { r = recordAdaptiveMatch(s, id, w); s = r.state; }
    return { s, r };
};

// --- Anchors + ceiling/headroom ---
c("anchors One 0.78 / Two 1.00 / Higher 1.27",
    ADAPTIVE_MODELS.ADAPTIVE_40.startSkill === 0.78 &&
    ADAPTIVE_MODELS.ADAPTIVE_30.startSkill === 1.00 &&
    ADAPTIVE_MODELS.ADAPTIVE_10.startSkill === 1.27);
c("ceiling 1.45 = Higher anchor + 0.18 headroom",
    ADAPTIVE_SKILL_CEILING === 1.45 &&
    near(ADAPTIVE_SKILL_CEILING -
        ADAPTIVE_MODELS.ADAPTIVE_10.startSkill, 0.18));
c("fresh Higher plays anchor, no first-win warm-up",
    skillForNextMatch(freshAdaptiveState("ADAPTIVE_10"), "ADAPTIVE_10")
        === 1.27 &&
    skillForNextMatch(freshAdaptiveState("ADAPTIVE_10"), "ADAPTIVE_10")
        !== ADAPTIVE_OPENING_SKILL &&
    !createAdaptiveStore(null).summary("ADAPTIVE_10").includes("warm-up"));
{
    // First Higher loss: only the small integral ease, the
    // next match is still ratio play near the anchor - no
    // warm-up repeat handing over a first win.
    const { s } = run("ADAPTIVE_10", [false]);
    c("Higher first loss eases by integral step only",
        near(s.skill, 1.27 - 0.008) &&
        skillForNextMatch(s, "ADAPTIVE_10") > 1.2);
}

// --- Tuning extrapolation to 1.45, never exact ---
{
    const at = (s) => tuningFor("ADAPTIVE_10", s);
    c("tuning stops at/below 1.30 unchanged (audit mapping valid)",
        near(at(1.30).aimSigmaDeg, 0.14) &&
        near(at(1.15).aimSigmaDeg, 0.33) &&
        near(at(1.0).aimSigmaDeg, 0.52));
    c("1.45 extrapolates tighter than 1.30, every sigma > 0",
        at(1.45).aimSigmaDeg < at(1.30).aimSigmaDeg &&
        at(1.45).aimSigmaDeg > 0 && at(1.45).powerSigma > 0 &&
        at(1.45).rankSigmaDeg > 0 && at(1.45).breakSigmaDeg > 0 &&
        at(1.45).breakPowerSigma > 0 && at(1.45).breakPower < 1 &&
        at(1.45).proSamples > at(1.30).proSamples);
    c("skill past ceiling clamps to ceiling tuning, never exact",
        at(9).aimSigmaDeg === at(1.45).aimSigmaDeg &&
        at(9).aimSigmaDeg > 0 && at(9).powerSigma > 0);
    let mono = true, prev = Infinity;
    for (let s = 0; s <= 1.45; s += 0.05) {
        const aim = at(s).aimSigmaDeg;
        if (!(aim < prev)) mono = false;
        prev = aim;
    }
    c("aim sigma strictly decreases 0 -> 1.45", mono);
}

// --- Cumulative indefinite integral ---
{
    // Exactly target over 200 Higher matches (9L+1W x20):
    // integral steps sum to zero, base back at the anchor.
    const seq = Array.from({ length: 20 },
        () => [...Array(9).fill(false), true]).flat();
    const { s, r } = run("ADAPTIVE_10", seq);
    c("200 matches at exactly 10/90 -> skill back at anchor",
        r.totalRatio === 0.1 && near(s.skill, 1.27, 1e-9));
    // Step size does not shrink with the total: after 1000
    // matches at target a win still moves skill the full
    // integral step, a loss 1/9 of it (the target ratio).
    const old = { matches: 1000, humanWins: 100, humanStreak: 0,
        computerStreak: 0, skill: 1.27 };
    const win = recordAdaptiveMatch(old, "ADAPTIVE_10", true);
    const loss = recordAdaptiveMatch(old, "ADAPTIVE_10", false);
    c("integral step full-size after 1000 matches, win:loss = 9:1",
        near(win.delta, 0.072) && near(loss.delta, -0.008) &&
        near(win.delta / -loss.delta, 9));
    // Deficit accumulates indefinitely (no window/reset):
    // 0-50 keeps easing well below the anchor.
    const buried = run("ADAPTIVE_10", Array(50).fill(false));
    c("0-50 cumulative deficit eases far below anchor",
        buried.s.skill < 0.9 && buried.r.direction === "easier");
    // Anti-windup: excess past the ceiling is not banked,
    // one computer win eases off the ceiling immediately.
    const hot = run("ADAPTIVE_10", Array(10).fill(true));
    const cooled = recordAdaptiveMatch(hot.s, "ADAPTIVE_10", false);
    c("ceiling anti-windup: loss eases immediately",
        hot.s.skill === ADAPTIVE_SKILL_CEILING &&
        cooled.state.skill < ADAPTIVE_SKILL_CEILING);
}

// --- Smooth computer-streak easing, no cliff ---
{
    c("streak ease smooth: 0 at allowance, ~0.006 one past, capped",
        computerStreakEase("ADAPTIVE_10", 9) === 0 &&
        computerStreakEase("ADAPTIVE_10", 10) > 0 &&
        computerStreakEase("ADAPTIVE_10", 10) < 0.01 &&
        computerStreakEase("ADAPTIVE_10", 20) >
            computerStreakEase("ADAPTIVE_10", 10) &&
        computerStreakEase("ADAPTIVE_10", 200) <= 0.05);
    // Per-match skill decrements over a 25-loss Higher run:
    // the allowance crossing (9 -> 10) must not jump like
    // the old 0.15 cliff; every decrement stays < 0.02.
    let s = freshAdaptiveState("ADAPTIVE_10");
    const drops = [];
    for (let i = 0; i < 25; i++) {
        const r = recordAdaptiveMatch(s, "ADAPTIVE_10", false);
        drops.push(s.skill - r.state.skill);
        s = r.state;
    }
    c("no easing cliff at allowance crossing (drops all < 0.02)",
        drops.every((d) => d > 0 && d < 0.02) &&
        drops[9] < drops[8] * 2 && drops[9] - drops[8] < 0.01);
}

// --- Human streak harder, boost temporary ---
{
    const two = run("ADAPTIVE_10", [true, true]);
    c("Higher 2-streak drives skill to 1.45 ceiling (past old 1.30)",
        two.r.streakGuard === "human-streak" &&
        two.s.skill === ADAPTIVE_SKILL_CEILING &&
        tuningFor("ADAPTIVE_10", two.s.skill).aimSigmaDeg <
            tuningFor("ADAPTIVE_10", 1.30).aimSigmaDeg);
    c("streak boost capped, zero for a single win",
        humanStreakBoost(1) === 0 && humanStreakBoost(2) === 0.05 &&
        humanStreakBoost(99) === 0.14);
    // Boost is an overlay, not cumulative: WWW then L leaves
    // exactly anchor + 3 win steps - 1 loss step (Two).
    const seq = run("ADAPTIVE_30", [true, true, true, false]);
    c("streak boost removed when streak ends (base unpolluted)",
        near(seq.s.skill, 1.0 + 3 * 0.056 - 0.024, 1e-9) &&
        seq.r.streakBoost === 0);
    // Persistence keeps headroom: stored 1.44 loads as 1.44.
    const mem = new Map([["8ballx.adaptivePractice.v1",
        JSON.stringify({ ADAPTIVE_10: { matches: 5, humanWins: 2,
            humanStreak: 2, computerStreak: 0, skill: 1.44 } })]]);
    const store = createAdaptiveStore({
        getItem: (k) => mem.get(k) ?? null, setItem: () => {} });
    c("stored skill above old 1.30 ceiling survives load",
        store.load("ADAPTIVE_10").skill === 1.44);
}

// --- Sequential sim: actual controller + audit skill mapping ---
{
    // Fixed mapping from the audit's two measured points,
    // logistic (logit-linear) through (1.15, 23%) and
    // (1.30, 9.5%): the only mapping the audit supports.
    const logit = (q) => Math.log(q / (1 - q));
    const slope = (logit(0.23) - logit(0.095)) / (1.30 - 1.15);
    const intercept = logit(0.23) + slope * 1.15;
    const humanWinProb = (skill) =>
        1 / (1 + Math.exp(-(intercept - slope * skill)));
    c("audit mapping reproduces 1.15->23%, 1.30->9.5%",
        near(humanWinProb(1.15), 0.23, 1e-12) &&
        near(humanWinProb(1.30), 0.095, 1e-12) &&
        humanWinProb(1.27) > 0.10 && humanWinProb(1.27) < 0.13);
    // Seeded sequential simulation through the real
    // controller: skill for each match from
    // skillForNextMatch, result drawn at the mapping's
    // probability, recorded with recordAdaptiveMatch.
    let seed = 488;
    const rng = () => {
        seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const SEQUENCES = 2000, MATCHES = 100;
    let wins = 0, firstTenWins = 0, firstMatchWins = 0;
    for (let q = 0; q < SEQUENCES; q++) {
        let s = freshAdaptiveState("ADAPTIVE_10");
        for (let m = 0; m < MATCHES; m++) {
            const skill = skillForNextMatch(s, "ADAPTIVE_10");
            const won = rng() < humanWinProb(skill);
            if (won) {
                wins++;
                if (m < 10) firstTenWins++;
                if (m === 0) firstMatchWins++;
            }
            s = recordAdaptiveMatch(s, "ADAPTIVE_10", won).state;
        }
    }
    const rate = wins / (SEQUENCES * MATCHES);
    const firstTenRate = firstTenWins / (SEQUENCES * 10);
    console.log(`Step488 sim: ${SEQUENCES}x${MATCHES} Higher matches, ` +
        `human rate ${(rate * 100).toFixed(2)}% ` +
        `(${(rate * 10).toFixed(2)} per 10), first-10 ` +
        `${(firstTenRate * 100).toFixed(2)}%, first match ` +
        `${(firstMatchWins / SEQUENCES * 100).toFixed(2)}%`);
    c("sequential sim expected ~1 win per 10 (rate 9-12%)",
        rate >= 0.09 && rate <= 0.12);
    c("first 10 also ~1 win, first match not handed over",
        firstTenRate >= 0.09 && firstTenRate <= 0.14 &&
        firstMatchWins / SEQUENCES < 0.2);
}
console.log(`Step488AdaptiveCalibration: ${p} passed, ${f} failed`);
process.exit(f ? 1 : 0);
