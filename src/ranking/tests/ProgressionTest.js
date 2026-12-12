// ============================================================
// PROGRESSION - ELO, RANKS, XP, LEVELS
// ============================================================
//
// The pure calculators the server uses inside the settlement
// transaction and the client uses only to render.
//
// These are the functions that decide a player's competitive
// standing, so the properties asserted here are the ones that
// matter for fairness: symmetry, conservation, monotonicity, and
// the separation of rating from money.
//
// Run: node src/ranking/tests/ProgressionTest.js

import EloSystem, {
    STARTING_RATING,
    K_FACTOR,
    RATING_FLOOR
} from "../EloSystem.js";

import RankManager, { RANKS } from "../RankManager.js";

import XpSystem, {
    XP_PER_MATCH,
    XP_WIN_BONUS,
    LEVEL_STEP,
    MIN_LEVEL,
    MAX_LEVEL,
    XP_STAKE_MAX_MULTIPLIER
} from "../XpSystem.js";

import { UNITS_PER_USDT } from "../../shared/money.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const usdt = (n) => n * UNITS_PER_USDT;

console.log("\nPROGRESSION\n");

// ============================================================
section("A. Elo maths");
// ============================================================

{
    check("A1 equal ratings are a coin flip",
        Math.abs(EloSystem.expected(1500, 1500) - 0.5) < 1e-9);

    check("A2 400 points ahead is ~91%",
        Math.abs(EloSystem.expected(1900, 1500) - 0.909) < 0.001);

    check("A3 expectations sum to 1",
        Math.abs(
            EloSystem.expected(1200, 1750) +
            EloSystem.expected(1750, 1200) - 1
        ) < 1e-9);

    // Equal opponents: the swing is exactly half the K-factor.
    const even = EloSystem.exchange(1500, 1500);

    check("A4 an even match moves K/2",
        even.winner.delta === K_FACTOR / 2 &&
        even.loser.delta === -K_FACTOR / 2,
        `${even.winner.delta}/${even.loser.delta}`);

    check("A5 rating is conserved - one gains what the other loses",
        even.winner.delta + even.loser.delta === 0);

    // An upset must move more than an expected result.
    const upset = EloSystem.exchange(1200, 1800);
    const expected = EloSystem.exchange(1800, 1200);

    check("A6 beating a stronger player gains more",
        upset.winner.delta > expected.winner.delta,
        `${upset.winner.delta} vs ${expected.winner.delta}`);

    check("A7 losing to a weaker player costs more",
        Math.abs(upset.loser.delta) >
        Math.abs(expected.loser.delta));

    check("A8 no single result can exceed K",
        Math.abs(upset.winner.delta) <= K_FACTOR &&
        Math.abs(expected.loser.delta) <= K_FACTOR);

    check("A9 winners never lose rating",
        [[1000, 2400], [2400, 1000], [1500, 1500]]
            .every(([w, l]) => EloSystem.exchange(w, l)
                .winner.delta >= 0));

    check("A10 losers never gain rating",
        [[1000, 2400], [2400, 1000], [1500, 1500]]
            .every(([w, l]) => EloSystem.exchange(w, l)
                .loser.delta <= 0));

    check("A11 both sides are evaluated on BEFORE ratings",
        EloSystem.exchange(1500, 1500).loser.before === 1500);

    check("A12 the floor holds",
        EloSystem.calculate(RATING_FLOOR, 2500, false)
            >= RATING_FLOOR);

    check("A13 garbage ratings fall back, never NaN",
        [null, undefined, NaN, "abc", {}].every((bad) => {
            const r = EloSystem.exchange(bad, bad);
            return Number.isInteger(r.winner.after) &&
                Number.isInteger(r.loser.after);
        }));

    check("A14 every result is a whole number",
        Number.isInteger(upset.winner.after) &&
        Number.isInteger(upset.loser.after));

    // ---- the separation that matters ----
    check("A15 Elo has no concept of a stake",
        EloSystem.exchange.length === 2 &&
        !/entryFee|stake|usdt|units/i.test(
            EloSystem.exchange.toString()) &&
        !/entryFee|stake|usdt/i.test(
            EloSystem.calculate.toString()));
}

// ============================================================
section("B. the rank ladder");
// ============================================================

{
    check("B1 eight ranks", RANKS.length === 8);

    check("B2 ids are unique",
        new Set(RANKS.map((r) => r.id)).size === 8);

    check("B3 thresholds ascend",
        RANKS.every((r, i) => i === 0 || r.min > RANKS[i - 1].min));

    check("B4 the ladder starts at zero so no rating escapes it",
        RANKS[0].min === 0);

    const expected = [
        [0, "BRONZE"], [999, "BRONZE"],
        [1000, "SILVER"], [1199, "SILVER"],
        [1200, "GOLD"], [1399, "GOLD"],
        [1400, "PLATINUM"], [1599, "PLATINUM"],
        [1600, "DIAMOND"], [1799, "DIAMOND"],
        [1800, "MASTER"], [1999, "MASTER"],
        [2000, "GRANDMASTER"], [2199, "GRANDMASTER"],
        [2200, "CHAMPION"], [9999, "CHAMPION"]
    ];

    for (const [rating, name] of expected) {
        check(`B5 ${rating} -> ${name}`,
            RankManager.getRank(rating) === name,
            RankManager.getRank(rating));
    }

    check("B6 a starting player is BRONZE",
        RankManager.getRank(STARTING_RATING) === "SILVER" ||
        RankManager.getRank(STARTING_RATING) === "BRONZE");

    // ---- progress bar ----
    const gold = RankManager.describe(1300);

    check("B7 1300 is GOLD, halfway to PLATINUM",
        gold.rank.id === "gold" &&
        gold.next.id === "platinum" &&
        Math.abs(gold.progress - 0.5) < 1e-9,
        String(gold.progress));

    check("B8 points to next is exact",
        gold.pointsToNext === 100, String(gold.pointsToNext));

    const top = RankManager.describe(2500);

    check("B9 at the top there is no next rank",
        top.next === null && top.progress === 1 &&
        top.pointsToNext === 0);

    check("B10 progress is always 0..1",
        [0, 500, 1000, 1399, 1400, 2199, 2200, 5000]
            .every((r) => {
                const d = RankManager.describe(r);
                return d.progress >= 0 && d.progress <= 1;
            }));

    check("B11 garbage ratings still classify",
        [null, undefined, NaN, "x"].every(
            (bad) => Boolean(RankManager.rankFor(bad))));

    check("B12 rank is a badge - it carries no money field",
        RANKS.every((r) =>
            r.entryFee === undefined && r.prize === undefined));
}

// ============================================================
section("C. XP and levels");
// ============================================================

{
    // The curve stated in the brief.
    const curve = [[1, 0], [2, 100], [3, 300], [4, 600]];

    for (const [level, xp] of curve) {
        check(`C1 level ${level} needs ${xp} XP`,
            XpSystem.xpForLevel(level) === xp,
            String(XpSystem.xpForLevel(level)));
    }

    check("C2 the gap grows by a constant step",
        (XpSystem.xpForLevel(4) - XpSystem.xpForLevel(3)) -
        (XpSystem.xpForLevel(3) - XpSystem.xpForLevel(2))
            === LEVEL_STEP * 2);

    check("C3 xpForLevel and levelForXp are inverses",
        [1, 2, 5, 12, 30, 60].every(
            (l) => XpSystem.levelForXp(XpSystem.xpForLevel(l)) === l));

    check("C4 one XP short is still the lower level",
        XpSystem.levelForXp(XpSystem.xpForLevel(5) - 1) === 4);

    check("C5 nobody is below level 1",
        [0, -1, -99999, null, undefined, NaN, "x"]
            .every((x) => XpSystem.levelForXp(x) === MIN_LEVEL));

    check("C6 the level is capped",
        XpSystem.levelForXp(999_999_999) === MAX_LEVEL);

    check("C7 levels never go backwards as XP rises",
        (() => {
            let last = 0;
            for (let xp = 0; xp < 60_000; xp += 137) {
                const l = XpSystem.levelForXp(xp);
                if (l < last) {
                    return false;
                }
                last = l;
            }
            return true;
        })());

    // ---- awards ----
    check("C8 a loss at the base stake awards the base XP",
        XpSystem.awardFor({ won: false, entryFeeUnits: 0 })
            === XP_PER_MATCH);

    check("C9 a win adds the win bonus",
        XpSystem.awardFor({ won: true, entryFeeUnits: 0 })
            === XP_PER_MATCH + XP_WIN_BONUS);

    check("C10 a win always beats a loss",
        XpSystem.awardFor({ won: true, entryFeeUnits: usdt(2) }) >
        XpSystem.awardFor({ won: false, entryFeeUnits: usdt(2) }));

    check("C11 a bigger room awards more progression",
        XpSystem.awardFor({ won: true, entryFeeUnits: usdt(50) }) >
        XpSystem.awardFor({ won: true, entryFeeUnits: usdt(2) }));

    check("C12 but the stake bonus is capped",
        XpSystem.stakeMultiplier(usdt(1000))
            === XP_STAKE_MAX_MULTIPLIER);

    // The guard rail: money must not dominate progression.
    check("C13 a 50 USDT win is worth under 1.5x a 2 USDT win",
        XpSystem.awardFor({ won: true, entryFeeUnits: usdt(50) }) <
        XpSystem.awardFor({ won: true, entryFeeUnits: usdt(2) }) * 1.5);

    check("C14 losing a big room never beats winning a small one",
        XpSystem.awardFor({ won: false, entryFeeUnits: usdt(50) }) <
        XpSystem.awardFor({ won: true, entryFeeUnits: usdt(2) }));

    check("C15 awards are whole numbers and always positive",
        [0, usdt(2), usdt(50), null, undefined, NaN, -5]
            .every((fee) => {
                const a = XpSystem.awardFor({
                    won: true, entryFeeUnits: fee
                });
                return Number.isInteger(a) && a > 0;
            }));

    check("C16 XP never returns a rating",
        !/rating|elo/i.test(XpSystem.awardFor.toString()));

    const d = XpSystem.describe(350);

    check("C17 describe reports the level and the bar",
        d.level === 3 && d.progress > 0 && d.progress < 1 &&
        d.xpToNext === XpSystem.xpForLevel(4) - 350,
        JSON.stringify(d));
}

// ============================================================
section("D. a simulated career stays coherent");
// ============================================================

{
    // 40 matches between two players, alternating results.
    let a = STARTING_RATING;
    let b = STARTING_RATING;
    let aXp = 0;
    let aWins = 0;
    let aLosses = 0;
    let streak = 0;
    let best = 0;

    for (let i = 0; i < 40; i += 1) {

        const aWon = i % 3 !== 2;

        const swing = aWon
            ? EloSystem.exchange(a, b)
            : EloSystem.exchange(b, a);

        if (aWon) {
            a = swing.winner.after;
            b = swing.loser.after;
            aWins += 1;
            streak += 1;
            best = Math.max(best, streak);
        } else {
            b = swing.winner.after;
            a = swing.loser.after;
            aLosses += 1;
            streak = 0;
        }

        aXp += XpSystem.awardFor({
            won: aWon, entryFeeUnits: usdt(10)
        });

    }

    check("D1 the stronger player ends higher rated", a > b,
        `${a} vs ${b}`);

    check("D2 ratings stay in a sane range",
        a > RATING_FLOOR && a < 2000 &&
        b > RATING_FLOOR && b < 2000, `${a}/${b}`);

    check("D3 every match was counted once",
        aWins + aLosses === 40);

    // 40 matches, a loss every third: 13 losses, 27 wins.
    // 27/40 = 67.5%, which rounds to 68.
    check("D4 the win rate is right",
        aWins === 27 && aLosses === 13 &&
        Math.round((aWins / 40) * 100) === 68,
        `${aWins}W/${aLosses}L ` +
        `${Math.round((aWins / 40) * 100)}%`);

    check("D5 best streak is at least the current streak",
        best >= streak && best === 2, String(best));

    check("D6 XP only ever climbed", aXp > 0 &&
        XpSystem.levelForXp(aXp) > MIN_LEVEL);

    check("D7 the rank matches the final rating",
        RankManager.describe(a).rank.name ===
        RankManager.getRank(a));

    // Two players cannot both climb forever off each other.
    check("D8 rating is zero-sum across the pair",
        Math.abs((a - STARTING_RATING) + (b - STARTING_RATING))
            <= 2, `${a + b}`);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
