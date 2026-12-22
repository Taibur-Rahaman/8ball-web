// Sentiment-driven shot style (2026-12-20, Sir): practice
// MODEL tiers sometimes spin, sometimes shoot fast, sometimes
// slow, based on match sentiment. Pins: sentiment mapping,
// style distribution per tier/sentiment (seeded sim counts),
// spin actually applied (english in disc, side/top/back),
// power bounds per style, think-time ordering, EASY still
// missable, non-MODEL untouched, no server/money import.
// Run: node src/game3d/tests/PracticeSentimentShotsTest.js
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
    SHOT_STYLE, SPIN_KIND, seededRng, sentimentFromContext,
    styleProbabilities, chooseShotStyle, applyShotStyle,
    stylePlannedShot
} from "../practice/sentimentShots.js";
import { planShot, execute } from "../practice/PracticeAI.js";
import { cushionEnglishKick } from "../physics/CushionEnglish.js";
import { strikeAngularVelocity } from "../physics/CueStrike.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => fs.readFileSync(path.join(HERE, rel), "utf8");
let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name} ${detail}`); }
};

const TIERS = ["MODEL_EASY", "MODEL_MEDIUM", "MODEL_HARD"];
const NEUTRAL = { scoreDiff: 0, streak: 0, ballsRemaining: 5,
    oppBallsRemaining: 5, chance: 0.7 };
const TRAILING_COLD = { scoreDiff: -3, streak: -3, ballsRemaining: 6,
    oppBallsRemaining: 3, chance: 0.6 };
const LEADING = { scoreDiff: 3, streak: 1, ballsRemaining: 2,
    oppBallsRemaining: 5, chance: 0.7 };
const HOT = { scoreDiff: 1, streak: 4, ballsRemaining: 3,
    oppBallsRemaining: 4, chance: 0.85 };
const HARD_SHOT = { scoreDiff: 0, streak: 0, ballsRemaining: 4,
    oppBallsRemaining: 4, chance: 0.15 };

// ---- A. sentiment mapping ----
{
    const trailing = sentimentFromContext(TRAILING_COLD);
    const leading = sentimentFromContext(LEADING);
    const neutral = sentimentFromContext(NEUTRAL);
    const hot = sentimentFromContext(HOT);
    check("A1 trailing+cold = DESPERATE, high comeback pressure",
        trailing.label === "DESPERATE" &&
        trailing.comebackPressure > 0.8 && trailing.confidence < -0.5,
        JSON.stringify(trailing));
    check("A2 leading = CALM, low pressure, positive confidence",
        leading.label === "CALM" && leading.comebackPressure < 0.2 &&
        leading.confidence > 0.3);
    check("A3 neutral is NEUTRAL with near-zero confidence",
        neutral.label === "NEUTRAL" && Math.abs(neutral.confidence) < 0.1);
    check("A4 hot streak = CONFIDENT, arousal above neutral",
        hot.label === "CONFIDENT" && hot.arousal > neutral.arousal);
    check("A5 scoreDiff derived from balls remaining",
        sentimentFromContext({ ballsRemaining: 2, oppBallsRemaining: 5 })
            .scoreDiff === 3 &&
        sentimentFromContext({ ballsRemaining: 6, oppBallsRemaining: 3 })
            .scoreDiff === -3);
    check("A6 difficulty from planner chance; eightOn adds pressure",
        Math.abs(sentimentFromContext({ chance: 0.15 }).difficulty - 0.85) < 1e-9 &&
        sentimentFromContext({ ...NEUTRAL, eightOn: true }).comebackPressure >
        neutral.comebackPressure);
    check("A7 garbage context fails safe to bounded sentiment",
        (() => { const s = sentimentFromContext({ scoreDiff: NaN, streak: "x" });
            return s.comebackPressure >= 0 && s.comebackPressure <= 1 &&
                s.confidence >= -1 && s.confidence <= 1; })());
}

// ---- B. probabilities: shape + direction ----
{
    for (const tier of TIERS) {
        for (const [name, ctx] of Object.entries(
            { NEUTRAL, TRAILING_COLD, LEADING, HOT, HARD_SHOT })) {
            const p = styleProbabilities(tier, sentimentFromContext(ctx));
            const sum = Object.values(p).reduce((a, b) => a + b, 0);
            check(`B1 ${tier}/${name} probabilities sum to 1, all styles live`,
                Math.abs(sum - 1) < 1e-9 &&
                Object.values(p).every((v) => v >= 0.02),
                JSON.stringify(p));
        }
    }
    const risk = (tier, ctx) => {
        const p = styleProbabilities(tier, sentimentFromContext(ctx));
        return p.FAST + p.SPIN;
    };
    check("B2 trailing+cold takes more FAST+SPIN risk than leading, every tier",
        TIERS.every((t) => risk(t, TRAILING_COLD) > risk(t, LEADING) + 0.15));
    check("B3 leading plays more SLOW than trailing, every tier",
        TIERS.every((t) =>
            styleProbabilities(t, sentimentFromContext(LEADING)).SLOW >
            styleProbabilities(t, sentimentFromContext(TRAILING_COLD)).SLOW + 0.1));
    check("B4 HARD spins most, EASY shoots FAST most (neutral)",
        styleProbabilities("MODEL_HARD", sentimentFromContext(NEUTRAL)).SPIN >
        styleProbabilities("MODEL_EASY", sentimentFromContext(NEUTRAL)).SPIN &&
        styleProbabilities("MODEL_EASY", sentimentFromContext(NEUTRAL)).FAST >
        styleProbabilities("MODEL_HARD", sentimentFromContext(NEUTRAL)).FAST);
    check("B5 hard shot slows down vs neutral, every tier",
        TIERS.every((t) =>
            styleProbabilities(t, sentimentFromContext(HARD_SHOT)).SLOW >
            styleProbabilities(t, sentimentFromContext(NEUTRAL)).SLOW));
    check("B6 non-MODEL levels are NORMAL-only (practice-MODEL scoped)",
        ["PRO", "EASY", "MEDIUM", "HARD", null].every((level) =>
            styleProbabilities(level, sentimentFromContext(TRAILING_COLD))
                .NORMAL === 1));
}

// ---- C. seeded distribution sim (counts, not just odds) ----
function distribution(tier, ctx, n = 20000, seed = 42) {
    const rng = seededRng(seed);
    const counts = { NORMAL: 0, SPIN: 0, FAST: 0, SLOW: 0 };
    for (let i = 0; i < n; i += 1) {
        counts[chooseShotStyle(tier, ctx, rng).style] += 1;
    }
    return Object.fromEntries(
        Object.entries(counts).map(([k, v]) => [k, v / n]));
}
{
    console.log("\n  style distribution (n=20000/tier, seed 42):");
    for (const [name, ctx] of Object.entries(
        { NEUTRAL, TRAILING_COLD, LEADING, HOT, HARD_SHOT })) {
        for (const tier of TIERS) {
            const d = distribution(tier, ctx);
            console.log(`    ${name.padEnd(14)} ${tier.padEnd(13)} ` +
                Object.entries(d).map(([k, v]) =>
                    `${k} ${(100 * v).toFixed(1)}%`).join("  "));
        }
    }
    console.log("");
    const easyTrail = distribution("MODEL_EASY", TRAILING_COLD);
    const easyLead = distribution("MODEL_EASY", LEADING);
    check("C1 sim: EASY trailing FAST > 35%, leading SLOW > trailing SLOW",
        easyTrail.FAST > 0.35 && easyLead.SLOW > easyTrail.SLOW + 0.1,
        JSON.stringify({ easyTrail, easyLead }));
    check("C2 sim: every style appears in every tier/sentiment",
        TIERS.every((t) => [NEUTRAL, TRAILING_COLD, LEADING].every((ctx) =>
            Object.values(distribution(t, ctx, 5000)).every((v) => v > 0.02))));
    check("C3 deterministic: same seed, same sequence",
        (() => {
            const a = seededRng(7), b = seededRng(7);
            return Array.from({ length: 50 }, () =>
                chooseShotStyle("MODEL_MEDIUM", TRAILING_COLD, a).style).join() ===
                Array.from({ length: 50 }, () =>
                    chooseShotStyle("MODEL_MEDIUM", TRAILING_COLD, b).style).join();
        })());
}

// ---- D. applying a style: power, spin, timing ----
const basePlan = () => ({ kind: "POT", number: 1, pocket: 0,
    direction: { x: 0, z: 1 }, power: 0.4, englishX: 0, englishY: 0,
    calledPocket: 0, chance: 0.7 });
function styled(tier, style, seed = 5, plan = basePlan()) {
    return applyShotStyle(plan, {
        style, sentiment: sentimentFromContext(NEUTRAL),
        probabilities: styleProbabilities(tier, sentimentFromContext(NEUTRAL))
    }, { level: tier, random: seededRng(seed) });
}
{
    for (const tier of TIERS) {
        let fastOk = true, slowOk = true, boundsOk = true;
        for (let seed = 1; seed <= 300; seed += 1) {
            const fast = styled(tier, "FAST", seed);
            const slow = styled(tier, "SLOW", seed);
            if (!(fast.power > 0.4 * 1.1 && fast.power <= 0.95)) fastOk = false;
            if (!(slow.power < 0.4 && slow.power >= 0.4 * 0.72)) slowOk = false;
            for (const s of [fast, slow, styled(tier, "SPIN", seed),
                styled(tier, "NORMAL", seed)]) {
                if (!(s.power >= 0.02 && s.power <= 0.98)) boundsOk = false;
                if (s.direction.x !== 0 || s.direction.z !== 1) boundsOk = false;
                if (s.calledPocket !== 0) boundsOk = false;
            }
        }
        check(`D1 ${tier} FAST powers up (capped), SLOW powers down (floored)`,
            fastOk && slowOk);
        check(`D2 ${tier} power/direction/call bounds hold for all styles`,
            boundsOk);
    }
    // Spin applied: english non-trivial, in disc, all kinds seen,
    // and it reaches real physics (CueStrike omega + cushion kick).
    const kinds = new Set();
    let spinOk = true, sideSeen = 0;
    for (let seed = 1; seed <= 600; seed += 1) {
        const s = styled("MODEL_MEDIUM", "SPIN", seed);
        kinds.add(s.spinKind);
        const mag = Math.hypot(s.englishX, s.englishY);
        if (!(mag > 0.25 && mag <= 0.9)) spinOk = false;
        if (s.spinKind === SPIN_KIND.SIDE && Math.abs(s.englishX) > 0.3) {
            sideSeen += 1;
            const omega = strikeAngularVelocity({
                direction: s.direction, speed: 10,
                englishX: s.englishX, englishY: s.englishY,
                mass: 0.17, radius: 0.11 });
            if (!(Math.abs(omega.y) > 1 &&
                Math.abs(cushionEnglishKick(omega.y)) > 0.01)) spinOk = false;
        }
        if (s.spinKind === SPIN_KIND.TOP && !(s.englishY > 0.25)) spinOk = false;
        if (s.spinKind === SPIN_KIND.BACK && !(s.englishY < -0.25)) spinOk = false;
    }
    check("D3 SPIN applies english (side/top/back), in disc, reaches physics",
        spinOk && sideSeen > 50 &&
        kinds.has("SIDE") && kinds.has("TOP") && kinds.has("BACK"),
        [...kinds].join(","));
    check("D4 planner scratch-avoid draw is kept under SPIN",
        (() => {
            const plan = { ...basePlan(), englishY: -0.6 };
            for (let seed = 1; seed <= 100; seed += 1) {
                const s = styled("MODEL_HARD", "SPIN", seed, plan);
                if (!(s.englishY <= -0.3)) return false;
            }
            return true;
        })());
    check("D5 HARD spin is more controlled than EASY spin (magnitude)",
        (() => {
            const avg = (tier) => {
                let sum = 0;
                for (let seed = 1; seed <= 400; seed += 1) {
                    const s = styled(tier, "SPIN", seed);
                    sum += Math.hypot(s.englishX, s.englishY);
                }
                return sum / 400;
            };
            return avg("MODEL_HARD") < avg("MODEL_EASY") - 0.1;
        })());
    check("D6 think time: FAST snaps, SLOW deliberates, SPIN in between",
        (() => {
            const avg = (style) => {
                let sum = 0;
                for (let seed = 1; seed <= 300; seed += 1) {
                    sum += styled("MODEL_MEDIUM", style, seed).thinkMs;
                }
                return sum / 300;
            };
            return avg("FAST") < 700 && avg("SLOW") > 1600 &&
                avg("SPIN") > avg("FAST") && avg("SPIN") < avg("SLOW");
        })());
    check("D7 break and non-MODEL plans are returned untouched",
        (() => {
            const brk = { ...basePlan(), kind: "BREAK" };
            return stylePlannedShot(brk, { level: "MODEL_EASY",
                    context: TRAILING_COLD, random: seededRng(1) }) === brk &&
                stylePlannedShot(basePlan(), { level: "PRO",
                    context: TRAILING_COLD, random: seededRng(1) }).style ===
                    undefined;
        })());
}

// ---- E. EASY stays missable; tier honesty ----
{
    // Aim wander of executed EASY shots across styles: a real
    // share must be off line by >0.5 degrees (sigma 0.4 base,
    // FAST/SPIN wider). Style must not make EASY accurate.
    const rng = seededRng(99);
    let off = 0;
    const n = 4000;
    for (let i = 0; i < n; i += 1) {
        const plan = stylePlannedShot(basePlan(), {
            level: "MODEL_EASY", context: TRAILING_COLD, random: rng });
        const shot = execute(plan, { level: "MODEL_EASY", random: rng });
        const deg = Math.abs(Math.atan2(shot.direction.x, shot.direction.z)) *
            180 / Math.PI;
        if (deg > 0.5) off += 1;
    }
    check("E1 MODEL EASY still missable (>25% of strokes >0.5deg off)",
        off / n > 0.25, `${(100 * off / n).toFixed(1)}% off`);
    check("E2 SLOW steadies, FAST loosens the same tier's hand",
        styled("MODEL_EASY", "SLOW").aimSigmaMultiplier < 1 &&
        styled("MODEL_EASY", "FAST").aimSigmaMultiplier > 1.3 &&
        styled("MODEL_HARD", "FAST").aimSigmaMultiplier <
        styled("MODEL_EASY", "FAST").aimSigmaMultiplier);
}

// ---- F. wired into planShot, MODEL only ----
{
    const table = {
        cue: { x: 0, z: -1 },
        balls: [{ number: 1, x: 0.4, z: 1.2 }, { number: 8, x: -1, z: 2.5 }],
        targets: [1], group: "SOLIDS", isBreak: false,
        eightOn: false, ballInHand: false, zone: "ANYWHERE",
        ballsRemaining: 6, oppBallsRemaining: 3, scoreDiff: -3
    };
    const styles = new Set();
    let wired = true;
    for (let seed = 1; seed <= 60; seed += 1) {
        const plan = planShot(table, { level: "MODEL_EASY",
            random: seededRng(seed), sentimentContext: { streak: -3 } });
        styles.add(plan.style);
        if (!Object.values(SHOT_STYLE).includes(plan.style) ||
            plan.sentiment?.label !== "DESPERATE" ||
            !Number.isFinite(plan.thinkMs) ||
            !(plan.power >= 0.02 && plan.power <= 0.98)) wired = false;
    }
    check("F1 planShot MODEL_EASY carries style+sentiment+thinkMs, varies",
        wired && styles.size >= 3, [...styles].join(","));
    const pro = planShot(table, { level: "PRO", random: seededRng(3) });
    check("F2 PRO plan carries no sentiment style",
        pro.style === undefined && pro.sentiment === undefined);
    check("F3 isolation: sentiment module has no server/money/network import",
        !/from\s+["'][^"']*(server|wallet|matchmaking|socket)/.test(
            read("../practice/sentimentShots.js")));
    check("F4 PracticeMatch feeds streak + style timing",
        /sentimentContext: \{ streak: this\._streak \}/.test(
            read("../practice/PracticeMatch.js")) &&
        /shot\.thinkMs/.test(read("../practice/PracticeMatch.js")));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
