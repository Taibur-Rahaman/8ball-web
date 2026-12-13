// ============================================================
// SKILL POINT + AUTO-MATCHING - hidden MMR (plan §8, §8b, §10)
// ============================================================
//
// Pure tests: SkillPointService's maths takes numbers, never a
// database, so this suite needs no PostgreSQL and runs anywhere.
// The DB persistence (recordMatchResults) is exercised by the
// settlement suites once migration 050 is applied; the table
// guard there means a database without it skips, never fails.
//
// The property that matters most is tested in section H: the
// hidden point must NEVER reach a client. The leak guard throws
// on a nested hidden field, the public shaper drops it, and a
// source grep proves no client-facing route or client file even
// names one of the forbidden identifiers.
//
// Run: node server/tests/SkillPointTest.js
//      npm test -- --filter=SkillPoint

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import SkillPointService, {
    SKILL_BASELINE,
    SKILL_FLOOR,
    SKILL_CAP,
    stakeBandFor,
    confidenceFor,
    kFactorFor,
    expectedScore,
    observedSubScores,
    combineSubScores,
    updateAfterMatch,
    applyDrillUpdate,
    recordDrillResult,
    applyDecay,
    searchRange,
    secondsToCap,
    findAutoMatch,
    assertNoHiddenFields,
    publicMatchmakingStatus
} from "../services/SkillPointService.js";

import { drillRecordToFeed } from "../services/ShotStatsFeed.js";

import { UNITS_PER_USDT } from "../config/stakes.js";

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

const newPlayer = (over = {}) => ({
    point: SKILL_BASELINE,
    subScores: {},
    matches: 0,
    wins: 0,
    losses: 0,
    winStreak: 0,
    lossStreak: 0,
    ...over
});

console.log("\nSKILL POINT + AUTO-MATCHING\n");

// ============================================================
section("A. Stake bands - one hidden point per band");
// ============================================================

{
    check("A1 free play is its own band",
        stakeBandFor(0) === "practice");

    check("A2 1-5 USDT is bronze",
        stakeBandFor(usdt(1)) === "bronze" &&
        stakeBandFor(usdt(5)) === "bronze");

    check("A3 6-20 USDT is silver",
        stakeBandFor(usdt(6)) === "silver" &&
        stakeBandFor(usdt(20)) === "silver");

    check("A4 21-100 USDT is gold",
        stakeBandFor(usdt(21)) === "gold" &&
        stakeBandFor(usdt(100)) === "gold");

    check("A5 101+ USDT is diamond",
        stakeBandFor(usdt(101)) === "diamond" &&
        stakeBandFor(usdt(32768)) === "diamond");

    check("A6 garbage fees fall back to practice, never crash",
        stakeBandFor(null) === "practice" &&
        stakeBandFor("abc") === "practice" &&
        stakeBandFor(NaN) === "practice");
}

// ============================================================
section("B. Confidence and K-factor - calibration is fast");
// ============================================================

{
    check("B1 a new account has zero confidence",
        confidenceFor(0) === 0);

    check("B2 confidence climbs with matches",
        confidenceFor(10) > confidenceFor(0) &&
        confidenceFor(90) > 0.89 &&
        confidenceFor(90) < 1,
        String(confidenceFor(90)));

    check("B3 first matches use the calibration K",
        kFactorFor(0) === 64 && kFactorFor(4) === 64);

    check("B4 matches 6-10 use the late calibration K",
        kFactorFor(5) === 48 && kFactorFor(9) === 48);

    check("B5 settled accounts use K 32",
        kFactorFor(10) === 32 && kFactorFor(500) === 32);

    check("B6 equal points are a coin flip",
        Math.abs(expectedScore(1500, 1500) - 0.5) < 1e-9);

    check("B7 400 points ahead is ~91%",
        Math.abs(expectedScore(1900, 1500) - 0.909) < 0.001);
}

// ============================================================
section("C. Sub-scores - observed, then combined");
// ============================================================

{
    const obs = observedSubScores({
        shots: 10, pots: 6, ballsPerTurn: 1.5,
        safetiesAttempted: 4, safetiesWon: 3,
        breakBalls: 2, won: true, point: 1000, opponentPoint: 1000
    });

    check("C1 pot rate 6/10 is 600",
        obs.pot === 600, String(obs.pot));

    check("C2 1.5 balls per turn is 500",
        obs.position === 500, String(obs.position));

    check("C3 safety 3/4 is 750",
        obs.safety === 750, String(obs.safety));

    check("C4 two balls on the break is 667",
        obs.break === 667, String(obs.break));

    check("C5 no shots means no pot evidence, not zero",
        observedSubScores({ shots: 0 }).pot === null);

    check("C6 no safeties means no safety evidence, not zero",
        observedSubScores({ shots: 5, pots: 2 })
            .safety === null);

    check("C7 baseline subs combine to the 1000 baseline",
        combineSubScores({}, 0.5) === SKILL_BASELINE);

    check("C8 perfect subs combine to 2000",
        combineSubScores({
            pot: 1000, position: 1000, safety: 1000,
            break: 1000, clutch: 1000
        }, 1) === 2000);

    check("C9 zero subs combine to 0",
        combineSubScores({
            pot: 0, position: 0, safety: 0,
            break: 0, clutch: 0
        }, 0) === 0);

    check("C10 pot skill weighs more than break skill",
        combineSubScores({ pot: 1000 }, 0.5)
        > combineSubScores({ break: 1000 }, 0.5));
}

// ============================================================
section("D. Point updates - result, calibration, smurf, streaks");
// ============================================================

{
    const evenWin = updateAfterMatch(newPlayer(), {
        won: true, opponentPoint: 1000, stats: {}
    });

    check("D1 a new player beating an equal gains K/2",
        evenWin.delta === 32, String(evenWin.delta));

    check("D2 the win is counted and the streak starts",
        evenWin.matches === 1 && evenWin.wins === 1 &&
        evenWin.winStreak === 1 && evenWin.lossStreak === 0);

    check("D3 confidence is no longer zero after one match",
        evenWin.confidence > 0 && evenWin.confidence < 1);

    const settledWin = updateAfterMatch(
        newPlayer({ matches: 50, wins: 25, losses: 25 }),
        { won: true, opponentPoint: 1000, stats: {} });

    check("D4 calibration moves faster than a settled account",
        evenWin.delta > settledWin.delta,
        `${evenWin.delta} vs ${settledWin.delta}`);

    const upset = updateAfterMatch(newPlayer(), {
        won: true, opponentPoint: 1800, stats: {}
    });
    const expected = updateAfterMatch(newPlayer(), {
        won: true, opponentPoint: 600, stats: {}
    });

    check("D5 beating a stronger player gains more",
        upset.delta > expected.delta,
        `${upset.delta} vs ${expected.delta}`);

    const loss = updateAfterMatch(newPlayer(), {
        won: false, opponentPoint: 1000, stats: {}
    });

    check("D6 a loss never gains point",
        loss.delta < 0 && loss.point < SKILL_BASELINE);

    check("D7 a loss resets the win streak and starts a loss streak",
        loss.winStreak === 0 && loss.lossStreak === 1);

    // Smurf: 3rd match, beats someone 150 above, potting 60%.
    const smurf = updateAfterMatch(
        newPlayer({ matches: 2, wins: 2, winStreak: 2 }),
        {
            won: true, opponentPoint: 1150,
            stats: { shots: 10, pots: 6 }
        });

    const plain = updateAfterMatch(
        newPlayer({ matches: 2, wins: 2, winStreak: 2 }),
        {
            won: true, opponentPoint: 1000,
            stats: { shots: 10, pots: 4 }
        });

    check("D8 a smurf win is flagged",
        smurf.smurf === true);

    check("D9 a smurf win moves up far faster than a plain win",
        smurf.delta > plain.delta * 2,
        `${smurf.delta} vs ${plain.delta}`);

    check("D10 a strong win by a settled account is not a smurf",
        updateAfterMatch(
            newPlayer({ matches: 50, wins: 30, losses: 20 }),
            {
                won: true, opponentPoint: 1150,
                stats: { shots: 10, pots: 6 }
            }).smurf === false);

    // Losing streak: 3 straight losses, loses to an equal.
    const streakLoss = updateAfterMatch(
        newPlayer({ matches: 20, wins: 10, losses: 10, lossStreak: 3 }),
        { won: false, opponentPoint: 1000, stats: {} });

    const freshLoss = updateAfterMatch(
        newPlayer({ matches: 20, wins: 10, losses: 10, lossStreak: 0 }),
        { won: false, opponentPoint: 1000, stats: {} });

    check("D11 a losing streak moves down at half speed",
        streakLoss.delta === Math.round(freshLoss.delta / 2),
        `${streakLoss.delta} vs ${freshLoss.delta}`);

    check("D12 three losses in a row is tilted",
        streakLoss.tilted === true && streakLoss.lossStreak === 4);

    check("D13 two losses is not tilted yet",
        updateAfterMatch(
            newPlayer({ matches: 20, lossStreak: 1 }),
            { won: false, opponentPoint: 1000, stats: {} })
            .tilted === false);

    // Booster flag: 5-win streak, then a collapse (1 pot in 10).
    const collapse = updateAfterMatch(
        newPlayer({ matches: 20, wins: 15, losses: 5, winStreak: 5 }),
        {
            won: false, opponentPoint: 1000,
            stats: { shots: 10, pots: 1 }
        });

    check("D14 a collapse after a win streak is flagged for review",
        collapse.flagForReview === true);

    check("D15 an ordinary loss is not flagged",
        updateAfterMatch(
            newPlayer({ matches: 20, wins: 10, losses: 10, winStreak: 1 }),
            {
                won: false, opponentPoint: 1000,
                stats: { shots: 10, pots: 4 }
            }).flagForReview === false);

    // Bounds: a floor player cannot fall through the floor.
    const floorLoss = updateAfterMatch(
        newPlayer({ point: SKILL_FLOOR, matches: 50 }),
        { won: false, opponentPoint: 3000, stats: {} });

    check("D16 the floor holds",
        floorLoss.point >= SKILL_FLOOR, String(floorLoss.point));

    const capWin = updateAfterMatch(
        newPlayer({ point: SKILL_CAP, matches: 50 }),
        { won: true, opponentPoint: 100, stats: {} });

    check("D17 the cap holds",
        capWin.point <= SKILL_CAP, String(capWin.point));

    // Sub-scores move towards evidence, and only where there is
    // evidence: a match with no safeties leaves safety alone.
    const withEvidence = updateAfterMatch(newPlayer(), {
        won: true, opponentPoint: 1000,
        stats: {
            shots: 10, pots: 9, ballsPerTurn: 3,
            safetiesAttempted: 0, breakBalls: 3
        }
    });

    check("D18 strong potting lifts the pot sub-score",
        withEvidence.subScores.pot > 500,
        String(withEvidence.subScores.pot));

    check("D19 no safety evidence leaves safety at baseline",
        withEvidence.subScores.safety === 500);

    check("D20 a full match still lands near the baseline point",
        withEvidence.point >= 1000 && withEvidence.point <= 1100,
        String(withEvidence.point));
}

// ============================================================
section("E. Decay - slow, towards baseline, never past it");
// ============================================================

{
    check("E1 no decay inside the 7-day grace",
        applyDecay(1200, 6) === 1200 && applyDecay(800, 7) === 800);

    check("E2 one idle week past grace costs 10",
        applyDecay(1200, 14) === 1190);

    check("E3 a weak player decays UP towards baseline",
        applyDecay(800, 14) === 810);

    check("E4 decay caps at 100 total",
        applyDecay(1200, 365) === 1100);

    check("E5 decay never crosses the baseline",
        applyDecay(1050, 365) === 1000 &&
        applyDecay(950, 365) === 1000);
}

// ============================================================
section("F. Search range - starts ±100, +50 per 30s, caps ±400");
// ============================================================

{
    check("F1 a settled player starts at ±100",
        searchRange(0, 1).halfWidth === 100);

    check("F2 a new player starts wider (low confidence)",
        searchRange(0, 0).halfWidth === 200);

    check("F3 +50 after 30 seconds",
        searchRange(30, 1).halfWidth === 150);

    check("F4 +100 after 60 seconds",
        searchRange(60, 1).halfWidth === 200);

    check("F5 the range caps at ±400",
        searchRange(180, 1).halfWidth === 400 &&
        searchRange(3600, 1).halfWidth === 400);

    check("F6 a settled player reaches the cap at 180s",
        secondsToCap(1) === 180);

    check("F7 a new player reaches the cap sooner (wider start)",
        secondsToCap(0) === 120);
}

// ============================================================
section("G. Auto-matching - toggle, tilt, bands, bot-fill");
// ============================================================

{
    const seeker = {
        userId: "seeker", hiddenPoint: 1000, stakeBand: "bronze",
        confidence: 1, lossStreak: 0, autoMatchEnabled: true
    };

    const pool = [
        { userId: "near", hiddenPoint: 1050, stakeBand: "bronze", online: true },
        { userId: "far", hiddenPoint: 1500, stakeBand: "bronze", online: true },
        { userId: "silver-near", hiddenPoint: 1010, stakeBand: "silver", online: true },
        { userId: "offline", hiddenPoint: 1000, stakeBand: "bronze", online: false },
        { userId: "opted-out", hiddenPoint: 1000, stakeBand: "bronze", online: true, autoMatchEnabled: false }
    ];

    check("G1 toggle OFF means no random match at all",
        findAutoMatch({ ...seeker, autoMatchEnabled: false }, pool, 0)
            .action === "AUTO_MATCH_OFF");

    check("G2 the closest in-band, in-range player is matched",
        findAutoMatch(seeker, pool, 0).opponentUserId === "near");

    check("G3 an out-of-range player is not matched",
        findAutoMatch(seeker,
            [{ userId: "far", hiddenPoint: 1500, stakeBand: "bronze", online: true }],
            0).action === "WAITING");

    check("G4 the range widening eventually reaches a farther player",
        findAutoMatch(seeker,
            [{ userId: "mid", hiddenPoint: 1300, stakeBand: "bronze", online: true }],
            120).action === "MATCH",
        "±300 after 120s should reach 1300");

    check("G5 offline and opted-out players are never matched",
        findAutoMatch(seeker,
            [pool[3], pool[4]], 0).action === "WAITING");

    check("G6 the seeker is never matched with themselves",
        findAutoMatch(seeker,
            [{ userId: "seeker", hiddenPoint: 1000, stakeBand: "bronze", online: true }],
            0).action === "WAITING");

    check("G7 a nearby tier does NOT match before 60s",
        findAutoMatch(seeker, [pool[2]], 30).action === "WAITING");

    check("G8 a nearby tier matches after 60s",
        findAutoMatch(seeker, [pool[2]], 60).opponentUserId === "silver-near");

    check("G9 a non-adjacent tier never matches (bronze vs gold)",
        findAutoMatch(seeker,
            [{ userId: "gold", hiddenPoint: 1000, stakeBand: "gold", online: true }],
            300).action === "BOT_FILL");

    check("G10 nobody in range after the cap is a bot-fill signal",
        findAutoMatch(seeker, [], 180).action === "BOT_FILL");

    check("G11 the bot-fill names the band, not a player",
        (() => {
            const r = findAutoMatch(seeker, [], 180);
            return r.stakeBand === "bronze"
                && r.pointBand.min === 600
                && r.pointBand.max === 1400;
        })());

    check("G12 before the cap it is WAITING, not a bot-fill",
        findAutoMatch(seeker, [], 179).action === "WAITING");

    const tilted = { ...seeker, lossStreak: 3 };

    check("G13 three losses in a row offers a break, not a match",
        findAutoMatch(tilted, pool, 0).action === "TILT_OFFER");

    check("G14 the tilt offer names a practice drill",
        findAutoMatch(tilted, pool, 0).practiceDrill === "safety");

    check("G15 an acknowledged tilt proceeds to matching",
        findAutoMatch(tilted, pool, 0, { tiltAcknowledged: true })
            .action === "MATCH");

    check("G16 two losses is not a tilt",
        findAutoMatch({ ...seeker, lossStreak: 2 }, pool, 0)
            .action === "MATCH");
}

// ============================================================
section("H. Leak guard - the hidden point never reaches a client");
// ============================================================

{
    let threw = false;

    try {
        assertNoHiddenFields({ profile: { hiddenPoint: 1234 } });
    } catch {
        threw = true;
    }

    check("H1 a nested hidden point throws", threw);

    threw = false;

    try {
        assertNoHiddenFields([
            { user: { subScores: { pot: 700 } } }
        ]);
    } catch {
        threw = true;
    }

    check("H2 a nested sub-score throws", threw);

    check("H3 clean payloads pass untouched",
        (() => {
            assertNoHiddenFields({
                profile: { rating: 1200, wins: 3 },
                history: []
            });
            return true;
        })());

    const pub = publicMatchmakingStatus({
        autoMatchEnabled: true,
        queued: true,
        waitedSeconds: 45,
        hiddenPoint: 1234,
        subScores: { pot: 700 },
        confidence: 0.9
    });

    check("H4 the public status keeps only whitelisted fields",
        pub.autoMatchEnabled === true
        && pub.queued === true
        && pub.waitedSeconds === 45
        && !("hiddenPoint" in pub)
        && !("subScores" in pub)
        && !("confidence" in pub),
        JSON.stringify(pub));

    check("H5 the public status defaults the toggle to ON",
        publicMatchmakingStatus({}).autoMatchEnabled === true);

    // Source grep: no client-facing route, no player-facing
    // client file, and neither public ranking service names a
    // forbidden identifier. SkillPointService itself is the one
    // place allowed to hold them, so it is not scanned.
    //
    // Deliberately NOT scanned: src/game3d/bots/ (bot
    // workstream, plan §7) - its hiddenPoint.js takes a point
    // as a function parameter to choose an AI level. Whether
    // that is a leak depends on whether a real player's point
    // is ever sent to the browser, which that workstream owns;
    // see the workstream summary. Nothing in the scanned set
    // may name the identifiers, whatever the bot module does.
    const root = path.resolve(
        path.dirname(fileURLToPath(import.meta.url)), "..", "..");

    const forbidden = [
        "hiddenPoint", "hidden_point",
        "skillPoint", "skill_point",
        "subScores", "sub_scores"
    ];

    const hits = [];

    const scanFile = (file) => {
        const text = readFileSync(file, "utf8");
        for (const word of forbidden) {
            if (text.includes(word)) {
                hits.push(`${path.relative(root, file)}:${word}`);
            }
        }
    };

    const scanDir = (dir) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                scanDir(full);
            } else if (entry.name.endsWith(".js")) {
                scanFile(full);
            }
        }
    };

    scanDir(path.join(root, "server", "routes"));

    scanFile(path.join(root, "server", "services", "RankingService.js"));
    scanFile(path.join(root, "server", "services", "MatchmakingService.js"));

    for (const dir of ["profile", "ranking", "match", "friends",
        "tournament", "wallet", "cues", "scenes", "challenges",
        "network", "utils", "shared"]) {
        scanDir(path.join(root, "src", dir));
    }

    check("H6 no route, ranking service or player-facing client " +
        "file names a hidden field",
        hits.length === 0, hits.slice(0, 5).join("; "));
}

section("I. Drill-feed consumer - sub-scores only, never the point");

/**
 * Minimal fake for the skill table: only the statements
 * recordDrillResult issues (table check, row lock read,
 * drill upsert). The match writer's INSERT (which carries
 * hidden_point) is deliberately unhandled - the drill path
 * must never issue it.
 */
class FakeSkillDb {

    constructor({ tableExists = true } = {}) {
        this.tableExists = tableExists;
        this.rows = new Map();
    }

    seed(userId, band, row) {
        this.rows.set(`${userId}|${band}`, { ...row });
    }

    async query(sql, params = []) {

        const q = String(sql).replace(/\s+/g, " ");

        if (q.includes("to_regclass")) {
            return { rows: [{ t: this.tableExists ? "player_skill_points" : null }] };
        }

        if (q.includes("FROM player_skill_points") && q.includes("FOR UPDATE")) {
            const row = this.rows.get(`${params[0]}|${params[1]}`);
            return { rows: row ? [{ ...row }] : [] };
        }

        if (q.includes("INSERT INTO player_skill_points") &&
            !q.includes("hidden_point = EXCLUDED")) {
            const key = `${params[0]}|${params[1]}`;
            const prev = this.rows.get(key) || {
                hidden_point: 1000, sub_pot: 500, sub_position: 500,
                sub_safety: 500, sub_break: 500, sub_clutch: 500,
                confidence: 0, matches_played: 0, skill_wins: 0,
                skill_losses: 0, win_streak: 0, loss_streak: 0,
                last_match_at: null, last_active_at: null
            };
            this.rows.set(key, {
                ...prev,
                sub_pot: params[2], sub_position: params[3],
                sub_safety: params[4], sub_break: params[5],
                sub_clutch: params[6], last_active_at: params[7]
            });
            return { rows: [], rowCount: 1 };
        }

        throw new Error(`FakeSkillDb: unhandled query: ${q.slice(0, 100)}`);

    }

}

const DRILL_USER = "11111111-1111-4111-8111-111111111111";

{
    const next = applyDrillUpdate(
        { point: 1000, subScores: {}, matches: 0, wins: 0, losses: 0,
            winStreak: 0, lossStreak: 0, confidence: 0 },
        { pot: 800, position: 750, safety: null, break: null, clutch: null });
    check("I1 a new account's sub-scores EMA towards the drill (alpha 0.35)",
        next.subScores.pot === 605 && next.subScores.position === 588 &&
        next.subScores.safety === 500 && next.subScores.break === 500 &&
        next.subScores.clutch === 500,
        JSON.stringify(next.subScores));

    const kept = applyDrillUpdate(
        { point: 1200, subScores: { pot: 700 }, matches: 20, wins: 12,
            losses: 8, winStreak: 2, lossStreak: 0, confidence: 20 / 30 },
        { pot: 800, position: null, safety: null, break: null, clutch: null });
    check("I2 a drill never moves the point, the match counts or a streak",
        kept.point === 1200 && kept.matches === 20 && kept.wins === 12 &&
        kept.losses === 8 && kept.winStreak === 2 && kept.lossStreak === 0 &&
        kept.confidence === 20 / 30,
        JSON.stringify(kept));

    const settled = applyDrillUpdate(
        { point: 1000, subScores: {}, matches: 20, wins: 0, losses: 0,
            winStreak: 0, lossStreak: 0, confidence: 0 },
        { pot: 800, position: null, safety: null, break: null, clutch: null });
    check("I3 a settled account learns slower (alpha 0.15)",
        settled.subScores.pot === 545,
        JSON.stringify(settled.subScores));

    const db = new FakeSkillDb();
    const applied = await recordDrillResult(db, {
        userId: DRILL_USER,
        record: {
            userId: DRILL_USER, kind: "drill", drill: "long-pot",
            score: 78, subScores: { pot: 80, control: 75, safety: null, break: null }
        }
    });
    const row = db.rows.get(`${DRILL_USER}|practice`);
    check("I4 a drill result writes the practice band: sub-scores move, point and counts do not",
        applied.applied === true && applied.stakeBand === "practice" &&
        row && row.sub_pot === 605 && row.sub_position === 588 &&
        row.sub_safety === 500 && row.sub_break === 500 &&
        row.hidden_point === 1000 && row.matches_played === 0 &&
        row.last_match_at === null && row.last_active_at !== null,
        JSON.stringify({ applied, row }));

    const db2 = new FakeSkillDb();
    db2.seed(DRILL_USER, "practice", {
        hidden_point: 1200, sub_pot: 700, sub_position: 500,
        sub_safety: 500, sub_break: 500, sub_clutch: 500,
        confidence: 5 / 15, matches_played: 5, skill_wins: 3,
        skill_losses: 2, win_streak: 1, loss_streak: 0,
        last_match_at: "2026-12-01T00:00:00.000Z",
        last_active_at: "2026-12-01T00:00:00.000Z"
    });
    await recordDrillResult(db2, {
        userId: DRILL_USER,
        record: {
            userId: DRILL_USER, kind: "drill", drill: "break",
            score: 40, subScores: { pot: null, control: null, safety: null, break: 40 }
        }
    });
    const row2 = db2.rows.get(`${DRILL_USER}|practice`);
    check("I5 an existing row: only the drilled sub-score moves, the point and last match stay",
        row2 && row2.sub_break === 465 && row2.sub_pot === 700 &&
        row2.hidden_point === 1200 && row2.matches_played === 5 &&
        row2.last_match_at === "2026-12-01T00:00:00.000Z",
        JSON.stringify(row2));

    check("I6 a drill never creates a paid-band row",
        db.rows.size === 1 && db2.rows.size === 1 &&
        [...db.rows.keys()][0].endsWith("|practice"));

    const noTable = new FakeSkillDb({ tableExists: false });
    const skipped = await recordDrillResult(noTable, {
        userId: DRILL_USER,
        record: {
            userId: DRILL_USER, kind: "drill", drill: "safety",
            score: 75, subScores: { pot: null, control: null, safety: 75, break: null }
        }
    });
    check("I7 a missing skill table skips quietly, never throws",
        skipped.applied === false && skipped.reason === "TABLE_MISSING" &&
        noTable.rows.size === 0);

    let threw = false;
    try {
        await recordDrillResult(null, { userId: DRILL_USER, record: {} });
    } catch {
        threw = true;
    }
    check("I8 recordDrillResult still validates its arguments", threw);

    check("I9 the DrillService feed record plugs straight into the update",
        (() => {
            const feed = drillRecordToFeed({
                userId: DRILL_USER, kind: "drill", drill: "safety",
                score: 75, subScores: { pot: null, control: null, safety: 75, break: null }
            });
            const out = applyDrillUpdate(
                { point: 1000, subScores: {}, matches: 0, wins: 0, losses: 0,
                    winStreak: 0, lossStreak: 0, confidence: 0 },
                feed);
            return out.subScores.safety === 588 &&
                out.subScores.pot === 500 && out.point === 1000;
        })());
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
