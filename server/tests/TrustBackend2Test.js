// ============================================================
// TRUST BACKEND 2 (Step 213 group 2, 2026-12-20)
// ============================================================
//
// Your-game shot aggregates + today summary + rewards odds
// audit, on top of TrustBackendTest (group 1):
//
//   * W  window aggregates (pure): potRate / breakSuccess /
//        longestRun from recorded shots only, foul-potted is
//        not potting, run resets on own miss and opponent
//        shot, break = table.isBreak with n=1 fallback only
//        when no table was recorded, minimum samples make
//        stats null, deltas null unless BOTH windows clear
//        the sample, worthPractising only when all three
//        areas are measured, avgShotTimeMs ALWAYS null (no
//        turn-start is recorded - the gap is documented in
//        YourGameStatsService, never estimated)
//   * T  today (pure): UTC day bounds, minutes 0 with no
//        matches, null on missing/implausible timestamps
//   * O  odds audit: mystery-box odds are the server config
//        table, sum to 100, already published in the rewards
//        payload; daily rewards pay Coins/tickets/skin days
//        and the box pays Coins/skins/badges/avatars - never
//        USDT; NO daily-spin / hourly-bonus implementation
//        exists server-side (pinned, so adding one without
//        published odds fails here)
//   * D  database: seeded recorded matches in current/prior
//        windows give exact aggregates + deltas, unrecorded
//        and out-of-window matches are counted/excluded
//        honestly, sparse/rookie players get nulls, today
//        matches/minutes/net from real rows + ledger (entry
//        signs through ABS, yesterday and DEPOSIT excluded),
//        HTTP your-game carries the new fields beside the old
//
// Scratch-DB shape like TrustBackendTest. Disposable Postgres
// on its own port via TEST_DB_* (see disposableDatabase.js).
//
// Run: node server/tests/TrustBackend2Test.js

process.env.ACCESS_TOKEN_SECRET ||= "test-dummy-secret-123";
process.env.REFRESH_TOKEN_SECRET ||= "test-dummy-refresh-123";

import "dotenv/config";

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
    assertNotProduction,
    checkCreateDatabasePermission,
    createScratchDatabase,
    migrateScratchDatabase,
    redirectProcessToScratch,
    scratchDatabaseName,
    scratchPool,
    cleanupScratchDatabase
} from "./support/scratchDatabase.js";
import {
    summariseWindow,
    windowStats,
    windowFields,
    worthPractising,
    todayMinutes,
    utcDayWindow,
    MIN_SHOTS,
    MIN_BREAKS,
    TODAY_ENTRY_TYPES,
    TODAY_REFUND_TYPES,
    TODAY_PAYOUT_TYPES
} from "../services/YourGameStatsService.js";
import {
    MYSTERY_BOX_ODDS,
    mysteryBoxOdds
} from "../config/badges.js";
import {
    DAILY_REWARDS,
    MYSTERY_BOX,
    COIN_EARN_SOURCES
} from "../config/rewards.js";

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel) =>
    fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(
            `  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

console.log("\nTRUST BACKEND 2 (STEP 213 GROUP 2)\n");

// ---- shot fixture builder (ShotRecorder entry shape) ----
const HERO = "hero-id";
const OPP = "opp-id";
let shotSeq = 0;
function shot(userId, { potted = [], foul = false,
    isBreak = false, table = true, at = null } = {}) {
    shotSeq += 1;
    return {
        n: shotSeq,
        userId,
        potted,
        foul,
        kept: potted.length > 0 && !foul,
        over: false,
        table: table ? { isBreak } : null,
        at
    };
}
function matchOf(build) {
    shotSeq = 0;
    return { shots: build() };
}

// ============================================================
// PURE - window aggregates
// ============================================================

section("pure: window aggregates");

{
    // Run resets: foul-potted is not potting; opponent shot
    // ends the visit; break success needs pot + no foul.
    const m = matchOf(() => [
        shot(HERO, { potted: [1], isBreak: true }),
        shot(HERO, { potted: [2] }),
        shot(HERO, { potted: [3], foul: true }),
        shot(OPP, {}),
        shot(HERO, { potted: [4] }),
        shot(HERO, { potted: [5] }),
        shot(HERO, { potted: [6] }),
        shot(HERO, {}),
        shot(OPP, { potted: [9] }),
        shot(HERO, { potted: [7] })
    ]);
    const s = summariseWindow([m, { shots: null }], HERO);
    check("W1 counts: 2 matches, 1 recorded, 8 hero shots",
        s.matches === 2 && s.recordedMatches === 1 &&
        s.shots === 8, JSON.stringify(s));
    check("W2 foul-potted is not a potting shot (6 of 8)",
        s.pottingShots === 6, String(s.pottingShots));
    check("W3 longest run 3 (foul and opponent reset it)",
        s.longestRun === 3, String(s.longestRun));
    check("W4 break counted once, successful",
        s.breaks === 1 && s.successfulBreaks === 1);

    // Break identification: table.isBreak wins; n=1 fallback
    // only when no table was recorded; a later shot with no
    // table is never a break; dry/foul breaks do not succeed.
    const legacy = matchOf(() => [
        shot(HERO, { potted: [1], table: false }),
        shot(HERO, { table: false }),
        shot(OPP, { table: false })
    ]);
    const legacySummary = summariseWindow([legacy], HERO);
    check("W5 legacy record: n=1 without table is the break",
        legacySummary.breaks === 1 &&
        legacySummary.successfulBreaks === 1,
        JSON.stringify(legacySummary));
    const tabled = matchOf(() => [
        shot(HERO, { potted: [1], isBreak: false }),
        shot(HERO, { potted: [2], isBreak: true })
    ]);
    check("W6 table present: isBreak decides, not n=1",
        summariseWindow([tabled], HERO).breaks === 1 &&
        summariseWindow([tabled], HERO)
            .successfulBreaks === 1);
    const foulBreak = matchOf(() => [
        shot(HERO, { potted: [1], foul: true, isBreak: true })
    ]);
    check("W7 break potting with a foul is not a success",
        summariseWindow([foulBreak], HERO)
            .successfulBreaks === 0);

    // Minimum samples: below them every stat is null, and
    // avgShotTimeMs is null even with timestamps present.
    const sparse = windowStats({
        shots: MIN_SHOTS - 1, pottingShots: MIN_SHOTS - 1,
        breaks: MIN_BREAKS - 1,
        successfulBreaks: MIN_BREAKS - 1, longestRun: 9
    });
    check("W8 below minimum sample: all stats null",
        sparse.potRate === null &&
        sparse.breakSuccess === null &&
        sparse.longestRun === null &&
        sparse.avgShotTimeMs === null,
        JSON.stringify(sparse));
    const timed = matchOf(() => Array.from(
        { length: 30 },
        (_, i) => shot(HERO, {
            potted: [1], isBreak: i === 0,
            at: 1_700_000_000_000 + i * 9000
        })));
    const timedStats = windowStats(
        summariseWindow([timed], HERO));
    check("W9 avgShotTimeMs null even with shot timestamps",
        timedStats.avgShotTimeMs === null &&
        timedStats.potRate === 1,
        JSON.stringify(timedStats));

    // Deltas + worth practising through windowFields.
    const now = new Date("2026-12-20T12:00:00Z");
    const daysAgo = (d) =>
        new Date(now.getTime() - d * 86400000);
    // One recorded match with exact hero totals: first break
    // (won when breakWins > 0) followed by runExtra potting
    // shots makes the longest run 1 + runExtra; remaining
    // breaks and potting shots are isolated by opponent
    // shots so they cannot extend the run.
    const bulk = (heroShots, potting, breaks, breakWins,
        runExtra) => matchOf(() => {
        const shots = [];
        let pottedLeft = potting;
        for (let b = 0; b < breaks; b += 1) {
            if (b > 0) shots.push(shot(OPP, {}));
            const won = b < breakWins;
            shots.push(shot(HERO, {
                potted: won ? [1] : [], isBreak: true
            }));
            if (won) pottedLeft -= 1;
            if (b === 0) {
                for (let r = 0; r < runExtra; r += 1) {
                    shots.push(shot(HERO, { potted: [2] }));
                    pottedLeft -= 1;
                }
            }
        }
        while (pottedLeft > 0) {
            shots.push(shot(OPP, {}));
            shots.push(shot(HERO, { potted: [3] }));
            pottedLeft -= 1;
        }
        while (shots.filter(
            (x) => x.userId === HERO).length < heroShots) {
            shots.push(shot(HERO, {}));
        }
        return shots;
    });
    // Current: 25 shots, 13 potting, 4 breaks 3 won, run 4
    // (break pot + 3 more). Prior: 20 shots, 5 potting,
    // 3 breaks 1 won, run 2 (break pot + 1).
    const fields = windowFields([
        { finishedAt: daysAgo(2),
            shots: bulk(25, 13, 4, 3, 3).shots },
        { finishedAt: daysAgo(40),
            shots: bulk(20, 5, 3, 1, 1).shots },
        { finishedAt: daysAgo(70),
            shots: bulk(30, 30, 5, 5, 9).shots },
        { finishedAt: daysAgo(3), shots: null }
    ], HERO, now);
    check("W10 window counts exclude >60d, include unrecorded",
        fields.windowDays === 30 &&
        fields.matchesInWindow === 2 &&
        fields.recordedMatchesInWindow === 1 &&
        fields.shotsInWindow === 25 &&
        fields.breaksInWindow === 4,
        JSON.stringify(fields));
    check("W10b design subline numerators (Step 214)",
        fields.pottingShotsInWindow === 13 &&
        fields.successfulBreaksInWindow === 3,
        JSON.stringify(fields));
    check("W11 exact rates/run",
        fields.potRate === 0.52 &&
        fields.breakSuccess === 0.75 &&
        fields.longestRun === 4,
        JSON.stringify(fields));
    check("W12 exact deltas vs prior 30d",
        fields.potRateDelta === 0.27 &&
        fields.breakSuccessDelta === 0.4167 &&
        fields.longestRunDelta === 2 &&
        fields.avgShotTimeMs === null &&
        fields.avgShotTimeMsDelta === null,
        JSON.stringify(fields));
    check("W13 worth practising is the weakest (pot)",
        fields.worthPractising &&
        fields.worthPractising.area === "pot" &&
        fields.worthPractising.value === 0.52,
        JSON.stringify(fields.worthPractising));

    const noPrior = windowFields([
        { finishedAt: daysAgo(2),
            shots: bulk(25, 13, 4, 3, 3).shots }
    ], HERO, now);
    check("W14 no prior window: stats stand, deltas null",
        noPrior.potRate === 0.52 &&
        noPrior.potRateDelta === null &&
        noPrior.breakSuccessDelta === null &&
        noPrior.longestRunDelta === null);
    const empty = windowFields([], HERO, now);
    check("W15 empty history: zero counts, null stats",
        empty.matchesInWindow === 0 &&
        empty.pottingShotsInWindow === 0 &&
        empty.successfulBreaksInWindow === 0 &&
        empty.potRate === null &&
        empty.breakSuccess === null &&
        empty.longestRun === null &&
        empty.worthPractising === null);

    check("W16 worthPractising needs all three measured",
        worthPractising({ breakSuccess: null, potRate: 0.1,
            longestRun: 1 }) === null &&
        worthPractising({ breakSuccess: 0.1, potRate: 0.9,
            longestRun: 7 }).area === "break" &&
        worthPractising({ breakSuccess: 0.9, potRate: 0.9,
            longestRun: 1 }).area === "run" &&
        worthPractising({ breakSuccess: 0.5, potRate: 0.5,
            longestRun: 7 }).area === "break");
}

// ============================================================
// PURE - today
// ============================================================

section("pure: today");

{
    const day = utcDayWindow(new Date("2026-12-20T23:59:00Z"));
    check("T1 UTC day bounds",
        day.startsAt.toISOString() ===
            "2026-12-20T00:00:00.000Z" &&
        day.endsAt.toISOString() ===
            "2026-12-21T00:00:00.000Z");
    check("T2 minutes: 0 with no matches, sum when stamped",
        todayMinutes([]) === 0 &&
        todayMinutes([
            { startedAt: "2026-12-20T10:00:00Z",
                finishedAt: "2026-12-20T10:12:00Z" },
            { startedAt: "2026-12-20T11:00:00Z",
                finishedAt: "2026-12-20T11:18:00Z" }
        ]) === 30);
    check("T3 minutes null on missing/implausible stamps",
        todayMinutes([{ startedAt: null,
            finishedAt: "2026-12-20T10:12:00Z" }]) === null &&
        todayMinutes([{
            startedAt: "2026-12-20T05:00:00Z",
            finishedAt: "2026-12-20T10:12:00Z" }]) === null &&
        todayMinutes([{
            startedAt: "2026-12-20T10:12:00Z",
            finishedAt: "2026-12-20T10:00:00Z" }]) === null);

    // Ledger type lists mirror ResponsiblePlayService.
    const responsible = read(
        "server/services/ResponsiblePlayService.js");
    const grab = (name) => {
        const m = responsible.match(new RegExp(
            `${name} = Object\\.freeze\\(\\s*\\[([^\\]]+)\\]`));
        return m ? [...m[1].matchAll(/"([A-Z_]+)"/g)]
            .map((x) => x[1]) : null;
    };
    check("T4 ledger types mirror ResponsiblePlayService",
        JSON.stringify(grab("LEDGER_ENTRY_TYPES")) ===
            JSON.stringify([...TODAY_ENTRY_TYPES]) &&
        JSON.stringify(grab("LEDGER_REFUND_TYPES")) ===
            JSON.stringify([...TODAY_REFUND_TYPES]) &&
        JSON.stringify(grab("LEDGER_PAYOUT_TYPES")) ===
            JSON.stringify([...TODAY_PAYOUT_TYPES]));
    const service = read(
        "server/services/YourGameStatsService.js")
        .replace(/\/\/.*/g, "");
    check("T5 stats service writes nothing, reads no coins",
        !/INSERT INTO|UPDATE |DELETE FROM/.test(service) &&
        !service.includes("coin_transactions") &&
        !service.includes("coin_balances"));
}

// ============================================================
// PURE - rewards odds audit
// ============================================================

section("pure: rewards odds audit");

{
    check("O1 mystery-box odds sum to 100, config is truth",
        MYSTERY_BOX_ODDS.reduce((n, r) => n + r.percent, 0)
            === 100 &&
        JSON.stringify(mysteryBoxOdds()) ===
            JSON.stringify(MYSTERY_BOX_ODDS.map(
                (r) => ({ ...r }))));
    const rewardsRoutes = read("server/routes/rewards.routes.js");
    check("O2 odds already published in rewards payload",
        rewardsRoutes.includes(
            "mysteryBoxOdds: mysteryBoxOdds()"));
    check("O3 daily rewards pay no USDT-shaped field",
        DAILY_REWARDS.every((d) =>
            Object.keys(d).every((k) =>
                ["day", "coins", "practiceTickets",
                    "freeChallengeEntries", "skinDays"]
                    .includes(k))));
    check("O4 mystery box pays coins/skins only, never USDT",
        MYSTERY_BOX.COIN_OPTIONS.every(
            (n) => Number.isInteger(n) && n > 0) &&
        MYSTERY_BOX.SKIN_OPTIONS.every(
            (s) => typeof s.skinId === "string") &&
        MYSTERY_BOX_ODDS.every((r) =>
            ["COINS", "SKIN", "BADGE", "AVATAR"]
                .includes(r.kind)));
    const dailyService = read(
        "server/services/DailyRewardsService.js");
    check("O5 daily claim never touches the USDT ledger",
        !dailyService.includes("wallet_transactions") &&
        !/creditUsdt|usdtUnits|USDT/.test(
            dailyService.replace(/\/\/.*/g, "")));
    check("O6 coin earn sources carry no spin/hourly source",
        !COIN_EARN_SOURCES.some((s) =>
            /SPIN|HOURLY/.test(s)));

    // No daily-spin / hourly-bonus implementation server-side.
    // If one is built, this fails until its odds live in
    // config and are published like the mystery box's.
    const serverDirs = ["server/services", "server/routes",
        "server/config"];
    const offenders = [];
    for (const dir of serverDirs) {
        for (const file of fs.readdirSync(
            path.join(REPO_ROOT, dir))) {
            if (!file.endsWith(".js")) continue;
            const text = read(`${dir}/${file}`)
                .replace(/\/\/.*/g, "");
            if (/daily[-_ ]?spin|hourly[-_ ]?bonus|spinWheel/i
                .test(text)) {
                offenders.push(`${dir}/${file}`);
            }
        }
    }
    check("O7 no server daily-spin/hourly-bonus exists",
        offenders.length === 0, offenders.join(","));
}

// ============================================================
// DATABASE - scratch only
// ============================================================

let dbError = null;
let pool = null;
let appPool = null;

{
    const permission = await checkCreateDatabasePermission();

    if (!permission.ok) {
        console.log(`\n  DB section SKIPPED - ${permission.reason}\n`);
        console.log(
            "  NOTE: the DB section did not run - no disposable " +
            "database was available. The Postgres claims " +
            "(window aggregates, today summary) are NOT " +
            "verified by this run.\n");
        console.log(
            `TRUST BACKEND 2: ${passed} passed, ${failed} failed ` +
            "(DB SKIPPED)\n");
        process.exit(2);
    }
}

const scratch = scratchDatabaseName();
assertNotProduction(scratch);
console.log(`  scratch database : ${scratch}`);
console.log("  production       : REFUSED");

await createScratchDatabase(scratch);

let redirected = false;

try {

    await migrateScratchDatabase(scratch);
    redirectProcessToScratch(scratch);
    redirected = true;

    const { default: RankingService } =
        await import("../services/RankingService.js");
    const { default: profileRoutes } =
        await import("../routes/profile.routes.js");

    pool = await scratchPool(scratch);

    async function dbUser(username) {
        const { rows } = await pool.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'x') RETURNING id`,
            [username, `${username}@example.invalid`]);
        return rows[0].id;
    }

    const hero = await dbUser("WindowHero1");
    const opp = await dbUser("WindowOpp1");
    const sparse = await dbUser("SparseShots1");
    const fresh = await dbUser("FreshWindow1");
    const noStamp = await dbUser("NoStampToday1");
    const longMatch = await dbUser("LongMatchToday1");
    const rookie = await dbUser("RookieWindow1");

    // Seed one finished match; shots (ShotRecorder shape with
    // real user ids) optional. finishedExpr/startedExpr are
    // SQL expressions so "today" is deterministic in UTC.
    async function seedMatch({ player, opponent, winner,
        finishedExpr, startedExpr = "NULL", shots = null }) {
        const { rows } = await pool.query(
            `INSERT INTO matches
                 (mode, entry_fee, pot_amount, status, winner_id,
                  started_at, finished_at)
             VALUES ('1V1', 100000, 180000, 'FINISHED', $1,
                     ${startedExpr}, ${finishedExpr})
             RETURNING id`,
            [winner]);
        const matchId = rows[0].id;
        await pool.query(
            `INSERT INTO match_players
                 (match_id, user_id, seat_number)
             VALUES ($1, $2, 1), ($1, $3, 2)`,
            [matchId, player, opponent]);
        if (shots) {
            await pool.query(
                `INSERT INTO match_shot_records
                     (match_id, shot_count, shots, stats)
                 VALUES ($1, $2, $3::jsonb, '{}'::jsonb)`,
                [matchId, shots.length, JSON.stringify(shots)]);
        }
        return matchId;
    }

    // Rewrite fixture ids to real ones.
    const real = (shots, player, opponent) => shots.map((s) => ({
        ...s,
        userId: s.userId === HERO ? player : opponent
    }));
    const daysAgo = (d) =>
        `NOW() - INTERVAL '${d} days'`;
    // "Today" fixtures must already be finished at ANY UTC
    // clock: the 30-day window rightly excludes future
    // finishes (finished_at <= now), so stamping fixed
    // 01:12/02:18/03:00 UTC finishes made D1 undercount
    // before 03:00 UTC (full-suite run91: expected 9, got
    // 6 at 01:11 UTC). Anchor to NOW() instead, clamped to
    // UTC day start so the finish still counts as today
    // even in the first minutes after midnight:
    //   dayStart <= finish <= NOW()   at every clock.
    // Starts are finish - duration, so a match seeded just
    // after midnight may have started yesterday; today
    // counts by finished_at and minutes sum durations, so
    // both stay exact. NOW() is one instant per INSERT, so
    // started/finished expressions agree.
    const utcDayStart =
        `(date_trunc('day', NOW() AT TIME ZONE 'UTC')` +
        ` AT TIME ZONE 'UTC')`;
    const todayPast = (minutesAgo) =>
        `GREATEST(${utcDayStart},` +
        ` NOW() - INTERVAL '${minutesAgo} minutes')`;
    const todayMatch = (minutesAgo, durationMinutes) => ({
        startedExpr: `(${todayPast(minutesAgo)}` +
            ` - INTERVAL '${durationMinutes} minutes')`,
        finishedExpr: todayPast(minutesAgo)
    });

    // ---- hero current window: 5 recorded matches ----
    // M1: 11 hero shots, 7 potting, break won, run 4.
    const m1 = matchOf(() => [
        shot(HERO, { potted: [1], isBreak: true }),
        shot(HERO, { potted: [2] }),
        shot(HERO, { potted: [3] }),
        shot(HERO, { potted: [4] }),
        shot(HERO, {}),
        shot(OPP, { potted: [9] }),
        shot(OPP, {}),
        shot(HERO, { potted: [5] }),
        shot(HERO, { potted: [6], foul: true }),
        shot(OPP, {}),
        shot(HERO, { potted: [7] }),
        shot(HERO, {}),
        shot(OPP, {}),
        shot(HERO, {}),
        shot(OPP, { potted: [10] }),
        shot(OPP, {}),
        shot(HERO, { potted: [8] })
    ]).shots;
    // M2: opp breaks; 6 hero shots, 2 potting.
    const m2 = matchOf(() => [
        shot(OPP, { potted: [9], isBreak: true }),
        shot(OPP, {}),
        shot(HERO, { potted: [1] }),
        shot(HERO, {}),
        shot(OPP, {}),
        shot(HERO, {}),
        shot(OPP, { potted: [10] }),
        shot(OPP, {}),
        shot(HERO, { potted: [2] }),
        shot(HERO, {}),
        shot(OPP, {}),
        shot(HERO, {})
    ]).shots;
    // M3: hero dry break; 5 hero shots, 2 potting, run 2.
    const m3 = matchOf(() => [
        shot(HERO, { isBreak: true }),
        shot(OPP, { potted: [9] }),
        shot(OPP, {}),
        shot(HERO, { potted: [1] }),
        shot(HERO, { potted: [2] }),
        shot(HERO, {}),
        shot(OPP, {}),
        shot(HERO, {})
    ]).shots;
    // M4/M5: hero break won, then miss / forfeit.
    const m4 = matchOf(() => [
        shot(HERO, { potted: [3], isBreak: true }),
        shot(HERO, {})
    ]).shots;
    const m5 = matchOf(() => [
        shot(HERO, { potted: [1], isBreak: true })
    ]).shots;
    // Current totals: 25 shots, 13 potting (0.52), 4 breaks
    // 3 won (0.75), longest run 4.
    for (const [i, shots] of [m1, m2, m3, m4, m5].entries()) {
        await seedMatch({
            player: hero, opponent: opp, winner: hero,
            finishedExpr: daysAgo(2 + i),
            shots: real(shots, hero, opp)
        });
    }
    // Unrecorded finished match in window: counted, no shots.
    await seedMatch({
        player: hero, opponent: opp, winner: opp,
        finishedExpr: daysAgo(3)
    });

    // ---- hero prior window: 20 shots, 5 potting (0.25),
    // 3 breaks 1 won (0.3333), longest run 2 ----
    const p1 = matchOf(() => [
        shot(HERO, { potted: [1], isBreak: true }),
        shot(HERO, { potted: [2] }),
        shot(HERO, {}), shot(OPP, {}), shot(HERO, {}),
        shot(OPP, {}), shot(HERO, {}), shot(OPP, {}),
        shot(HERO, {}), shot(OPP, {}), shot(HERO, {})
    ]).shots;
    const p2 = matchOf(() => [
        shot(HERO, { isBreak: true }), shot(OPP, {}),
        shot(HERO, { potted: [1] }), shot(HERO, {}),
        shot(OPP, {}), shot(HERO, {}), shot(OPP, {}),
        shot(HERO, {}), shot(OPP, {}), shot(HERO, {})
    ]).shots;
    const p3 = matchOf(() => [
        shot(HERO, { isBreak: true }), shot(OPP, {}),
        shot(HERO, { potted: [1] }), shot(HERO, {}),
        shot(OPP, {}), shot(HERO, { potted: [2] }),
        shot(HERO, {}), shot(OPP, {}), shot(HERO, {}),
        shot(OPP, {}), shot(HERO, {})
    ]).shots;
    for (const [i, shots] of [p1, p2, p3].entries()) {
        await seedMatch({
            player: hero, opponent: opp, winner: opp,
            finishedExpr: daysAgo(40 + i),
            shots: real(shots, hero, opp)
        });
    }
    // Older than both windows: perfect record, must not leak.
    const old = matchOf(() => [
        shot(HERO, { potted: [1], isBreak: true }),
        ...Array.from({ length: 29 },
            () => shot(HERO, { potted: [2] }))
    ]).shots;
    await seedMatch({
        player: hero, opponent: opp, winner: hero,
        finishedExpr: daysAgo(70),
        shots: real(old, hero, opp)
    });

    // ---- hero today: W 12min, L 18min, draw 0min, all
    // already finished today at any clock (see todayPast) --
    await seedMatch({
        player: hero, opponent: opp, winner: hero,
        ...todayMatch(50, 12)
    });
    await seedMatch({
        player: hero, opponent: opp, winner: opp,
        ...todayMatch(30, 18)
    });
    await seedMatch({
        player: hero, opponent: opp, winner: null,
        ...todayMatch(10, 0)
    });
    // Ledger today: entries both signs, win, refund; plus a
    // yesterday win and a today DEPOSIT that must not count.
    // Net = 180000 + 50000 - 200000 = 30000.
    const ledger = [
        ["MATCH_ENTRY", -100000, todayPast(55)],
        ["MATCH_ENTRY", 100000, todayPast(35)],
        ["MATCH_WIN", 180000, todayPast(50)],
        ["MATCH_REFUND", 50000, todayPast(10)],
        ["MATCH_WIN", 999999,
            `(${utcDayStart} - INTERVAL '1 hour')`],
        ["DEPOSIT", 5000000, todayPast(45)]
    ];
    for (const [type, amount, at] of ledger) {
        await pool.query(
            `INSERT INTO wallet_transactions
                 (user_id, type, amount, balance_before,
                  balance_after, created_at)
             VALUES ($1, $2, $3, 0, 0, ${at})`,
            [hero, type, amount]);
    }

    // ---- sparse: 10 perfect shots, 2 breaks - all null ----
    const sparseShots = matchOf(() => [
        shot(HERO, { potted: [1], isBreak: true }),
        shot(HERO, { potted: [2], isBreak: true }),
        ...Array.from({ length: 8 },
            () => shot(HERO, { potted: [3] }))
    ]).shots;
    await seedMatch({
        player: sparse, opponent: opp, winner: sparse,
        finishedExpr: daysAgo(1),
        shots: real(sparseShots, sparse, opp)
    });

    // ---- fresh: current window only, 20 shots 10 potting,
    // 1 break - pot/run stand, break/worth/deltas null ----
    const freshShots = matchOf(() => {
        const shots = [shot(HERO,
            { potted: [1], isBreak: true })];
        for (let i = 0; i < 9; i += 1) {
            shots.push(shot(OPP, {}));
            shots.push(shot(HERO, { potted: [2] }));
        }
        for (let i = 0; i < 10; i += 1) {
            shots.push(shot(HERO, {}));
        }
        return shots;
    }).shots;
    await seedMatch({
        player: fresh, opponent: opp, winner: fresh,
        finishedExpr: daysAgo(1),
        shots: real(freshShots, fresh, opp)
    });

    // ---- todayMinutes null cases ----
    await seedMatch({
        player: noStamp, opponent: opp, winner: noStamp,
        finishedExpr: todayPast(20)
    });
    await seedMatch({
        player: longMatch, opponent: opp, winner: opp,
        // Started 4h before day start, finished today:
        // duration always > the 3h plausibility cap.
        startedExpr:
            `(${utcDayStart} - INTERVAL '4 hours')`,
        finishedExpr: todayPast(20)
    });

    section("database: window aggregates + today");

    {
        const game = await RankingService.getYourGame(
            pool, hero);
        check("D1 hero window counts",
            game.windowDays === 30 &&
            game.matchesInWindow === 9 &&
            game.recordedMatchesInWindow === 5 &&
            game.shotsInWindow === 25 &&
            game.breaksInWindow === 4,
            JSON.stringify(game));
        check("D2 hero exact stats",
            game.potRate === 0.52 &&
            game.breakSuccess === 0.75 &&
            game.longestRun === 4 &&
            game.avgShotTimeMs === null,
            JSON.stringify(game));
        check("D3 hero exact deltas",
            game.potRateDelta === 0.27 &&
            game.breakSuccessDelta === 0.4167 &&
            game.longestRunDelta === 2 &&
            game.avgShotTimeMsDelta === null,
            JSON.stringify(game));
        check("D4 hero worth practising = pot",
            game.worthPractising &&
            game.worthPractising.area === "pot" &&
            game.worthPractising.value === 0.52,
            JSON.stringify(game.worthPractising));
        check("D5 hero today matches/wins/losses/minutes",
            game.todayMatches === 3 &&
            game.todayWins === 1 &&
            game.todayLosses === 1 &&
            game.todayMinutes === 30,
            JSON.stringify(game));
        check("D6 hero today net from ledger only",
            game.todayNetUnits === 30000,
            String(game.todayNetUnits));
        check("D7 old fields still present beside new",
            "matchesPlayed" in game && "winRate" in game &&
            "recentForm" in game && "lastPlayedAt" in game &&
            game.recentForm.length === 10);

        const sparseGame = await RankingService.getYourGame(
            pool, sparse);
        check("D8 sparse: counts real, stats null",
            sparseGame.matchesInWindow === 1 &&
            sparseGame.shotsInWindow === 10 &&
            sparseGame.breaksInWindow === 2 &&
            sparseGame.potRate === null &&
            sparseGame.breakSuccess === null &&
            sparseGame.longestRun === null &&
            sparseGame.worthPractising === null &&
            sparseGame.potRateDelta === null,
            JSON.stringify(sparseGame));

        const freshGame = await RankingService.getYourGame(
            pool, fresh);
        check("D9 fresh: pot/run stand, break/deltas null",
            freshGame.potRate === 0.5 &&
            freshGame.longestRun === 1 &&
            freshGame.breakSuccess === null &&
            freshGame.worthPractising === null &&
            freshGame.potRateDelta === null &&
            freshGame.longestRunDelta === null,
            JSON.stringify(freshGame));

        const rookieGame = await RankingService.getYourGame(
            pool, rookie);
        check("D10 rookie: zero counts, null stats, today 0",
            rookieGame.matchesInWindow === 0 &&
            rookieGame.recordedMatchesInWindow === 0 &&
            rookieGame.shotsInWindow === 0 &&
            rookieGame.breaksInWindow === 0 &&
            rookieGame.potRate === null &&
            rookieGame.breakSuccess === null &&
            rookieGame.avgShotTimeMs === null &&
            rookieGame.longestRun === null &&
            rookieGame.worthPractising === null &&
            rookieGame.todayMatches === 0 &&
            rookieGame.todayWins === 0 &&
            rookieGame.todayLosses === 0 &&
            rookieGame.todayMinutes === 0 &&
            rookieGame.todayNetUnits === 0,
            JSON.stringify(rookieGame));

        const noStampGame = await RankingService.getYourGame(
            pool, noStamp);
        const longGame = await RankingService.getYourGame(
            pool, longMatch);
        check("D11 todayMinutes null when stamps cannot carry it",
            noStampGame.todayMatches === 1 &&
            noStampGame.todayMinutes === null &&
            longGame.todayMatches === 1 &&
            longGame.todayMinutes === null,
            JSON.stringify({
                a: noStampGame.todayMinutes,
                b: longGame.todayMinutes
            }));
    }

    section("routes: your-game carries the new fields");

    {
        const express = (await import("express")).default;
        const jwt = (await import("jsonwebtoken")).default;
        const app = express();
        app.use(express.json());
        app.use("/api/profile", profileRoutes);

        const tokenFor = (userId) => jwt.sign(
            { sub: userId, username: userId },
            process.env.ACCESS_TOKEN_SECRET,
            { expiresIn: "5m", issuer: "8ball-platform" });

        const server = app.listen(0);
        await new Promise((resolve) =>
            server.once("listening", resolve));
        try {
            const base =
                `http://127.0.0.1:${server.address().port}`;
            const call = async (id) => {
                const res = await fetch(
                    `${base}/api/profile/your-game`, {
                        headers: id ? { Authorization:
                            `Bearer ${tokenFor(id)}` } : {}
                    });
                return { status: res.status,
                    body: await res.json() };
            };
            const anon = await call(null);
            check("R1 your-game anon still 401",
                anon.status === 401);
            const heroRes = await call(hero);
            const yg = heroRes.body.yourGame || {};
            check("R2 HTTP hero aggregates + today",
                heroRes.status === 200 &&
                yg.potRate === 0.52 &&
                yg.breakSuccess === 0.75 &&
                yg.longestRun === 4 &&
                yg.avgShotTimeMs === null &&
                yg.potRateDelta === 0.27 &&
                yg.worthPractising &&
                yg.worthPractising.area === "pot" &&
                yg.todayMatches === 3 &&
                yg.todayMinutes === 30 &&
                yg.todayNetUnits === 30000,
                JSON.stringify(yg).slice(0, 300));
            const rookieRes = await call(rookie);
            const rg = rookieRes.body.yourGame || {};
            check("R3 HTTP rookie nulls, never fabricated zeros",
                rookieRes.status === 200 &&
                rg.potRate === null &&
                rg.breakSuccess === null &&
                rg.longestRun === null &&
                rg.worthPractising === null &&
                rg.todayNetUnits === 0 &&
                rg.winRate === null);
        } finally {
            await new Promise((resolve) =>
                server.close(resolve));
        }
    }

} catch (error) {
    dbError = error;
} finally {
    try { if (pool) await pool.end(); } catch { /* closed */ }
    if (redirected) {
        appPool = (await import("../config/database.js")).default;
    }
    try { if (appPool) await appPool.end(); } catch { /* closed */ }
    await cleanupScratchDatabase(scratch);
}

if (dbError) {
    console.error("\n  SECTION CRASHED:", dbError);
    console.log(
        `\nTRUST BACKEND 2: ${passed} passed, ` +
        `${failed} failed (SECTION CRASHED)\n`);
    process.exitCode = 1;
} else {
    console.log(
        `\nTRUST BACKEND 2: ${passed} passed, ${failed} failed\n`);
    process.exitCode = failed === 0 ? 0 : 1;
}
