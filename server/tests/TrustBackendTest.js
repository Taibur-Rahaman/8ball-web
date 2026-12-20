// ============================================================
// TRUST BACKEND (Step 213, 2026-12-20)
// ============================================================
//
// Backend for the design's "Trust and coming back" section:
//
//   * H  match history pagination: limit/offset clamped,
//        total/hasMore exact, pages concatenate with no
//        overlap, non-FINISHED matches never counted,
//        opponent masked first3+### unless an accepted
//        friend (opponentMasked says which)
//   * Y  your-game aggregates: real columns only, winRate
//        null with no decided match, highestStakeUnits null
//        with no stake recorded, recentForm newest-first from
//        real FINISHED matches (a draw is neither W nor L but
//        still counts for lastPlayedAt), rookie nulls/empty
//   * P  report a problem: validation (category/message/
//        matchId), stored RECEIVED, create answer echoes no
//        message and no user id, DB-count rate limit 5/hour
//        (old reports do not count), my-reports own-only
//        newest-first capped at 20, matchId needs no matches
//        row (migration 079 has no FK there on purpose)
//   * M  migration 079: idempotent re-run, category/message/
//        status checks bite, user delete cascades reports
//   * R  routes: history + your-game (declared before
//        /:userId, own only, 401 anon), support POST 201 /
//        400 / 429, my-reports own-only, public card intact
//   * S  source: server.js mounts /api/support, clients use
//        API_BASE-relative paths, no money path in support
//
// Scratch-DB shape like ChatReportReviewTest: create, then
// try { migrate; redirect; all work } finally { end pools;
// cleanup }. Dynamic imports only after the redirect, so no
// static chain reaches config/database.js.
//
// Run: node server/tests/TrustBackendTest.js
//      npm test -- --filter=TrustBackend

// Dummy token secrets for the route section (the
// authenticate middleware reads them at import). Dummies
// for this suite, never real secrets; process env only.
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

console.log("\nTRUST BACKEND (STEP 213)\n");

// ============================================================
// SOURCE - always runs, no database needed
// ============================================================

section("source: wiring + shapes");

{
    const serverJs = read("server/server.js");
    check("S1 server.js mounts /api/support router",
        serverJs.includes('app.use("/api/support", createSupportRouter())') &&
        serverJs.includes(
            'from "./routes/support.routes.js"'));

    const profileRoutes = read("server/routes/profile.routes.js");
    check("S2 your-game declared before /:userId",
        profileRoutes.indexOf('"/your-game"') > -1 &&
        profileRoutes.indexOf('"/your-game"') <
            profileRoutes.indexOf('"/:userId"'));
    check("S3 history route passes limit+offset through",
        profileRoutes.includes("offset: req.query.offset"));

    const supportClient = read("src/network/SupportClient.js");
    check("S4 SupportClient paths are API_BASE-relative",
        supportClient.includes('"/support/report-problem"') &&
        supportClient.includes('"/support/my-reports"') &&
        !supportClient.includes('"/api/'));
    const profileClient = read("src/network/ProfileClient.js");
    check("S5 ProfileClient getYourGame + paged getHistory",
        profileClient.includes('"/profile/your-game"') &&
        profileClient.includes("getHistory(limit = 10, offset = 0)"));

    const migration = read(
        "database/migrations/079_problem_reports.sql");
    check("S6 migration 079 is idempotent DDL",
        migration.includes(
            "CREATE TABLE IF NOT EXISTS problem_reports") &&
        migration.includes(
            "CREATE INDEX IF NOT EXISTS " +
            "idx_problem_reports_user_recent") &&
        !/INSERT INTO|UPDATE |DELETE FROM/.test(migration));
    check("S7 migration checks category/message/status",
        migration.includes("'match', 'payment', 'account', " +
            "'bug', 'other'") &&
        migration.includes(
            "char_length(message) BETWEEN 1 AND 1000") &&
        migration.includes(
            "'RECEIVED', 'REVIEWING', 'CLOSED'") &&
        migration.includes("DEFAULT 'RECEIVED'"));
    check("S8 match_id carries no foreign key (on purpose)",
        /match_id UUID,/.test(migration) &&
        !/match_id UUID[^,]*REFERENCES/.test(migration));

    const supportService = read("server/services/SupportService.js");
    check("S9 support service touches no money table",
        !/wallets|escrows|wallet_transactions|balance/
            .test(supportService.replace(/\/\/.*/g, "")));
}

// ============================================================
// DATABASE - scratch only (ChatReportReviewTest shape)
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
            "(pagination, your-game, problem reports) are NOT " +
            "verified by this run.\n");
        console.log(
            `TRUST BACKEND: ${passed} passed, ${failed} failed ` +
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

    // ---- IMPORTED AFTER THE REDIRECT, INSIDE THE TRY ----
    const {
        default: RankingService,
        normalizeHistoryLimit,
        normalizeHistoryOffset,
        MAX_HISTORY_OFFSET
    } = await import("../services/RankingService.js");
    const {
        default: SupportService,
        validateProblemReport,
        PROBLEM_CATEGORIES,
        PROBLEM_REPORT_LIMIT,
        MY_REPORTS_LIMIT
    } = await import("../services/SupportService.js");
    const { default: profileRoutes } =
        await import("../routes/profile.routes.js");
    const { createSupportRouter } =
        await import("../routes/support.routes.js");

    pool = await scratchPool(scratch);

    // --------------------------------------------------------
    section("pure: clamps + validation");
    // --------------------------------------------------------

    check("H0 history limit clamps",
        normalizeHistoryLimit(undefined) === 20 &&
        normalizeHistoryLimit("garbage") === 20 &&
        normalizeHistoryLimit(0) === 20 &&
        normalizeHistoryLimit(-5) === 1 &&
        normalizeHistoryLimit(2.9) === 2 &&
        normalizeHistoryLimit(9999) === 50);
    check("H0b history offset clamps",
        normalizeHistoryOffset(undefined) === 0 &&
        normalizeHistoryOffset("banana") === 0 &&
        normalizeHistoryOffset(-3) === 0 &&
        normalizeHistoryOffset("7") === 7 &&
        normalizeHistoryOffset(10 ** 9) === MAX_HISTORY_OFFSET);

    check("P0 categories are the five the screen offers",
        JSON.stringify(PROBLEM_CATEGORIES) === JSON.stringify(
            ["match", "payment", "account", "bug", "other"]));
    check("P0b validation accepts + trims a good report",
        (() => {
            const v = validateProblemReport({
                category: "bug", message: "  it broke  " });
            return v.ok && v.message === "it broke" &&
                v.matchId === null;
        })());
    check("P0c validation refuses bad category/message/matchId",
        validateProblemReport(
            { category: "money", message: "x" })
            .error === "INVALID_CATEGORY" &&
        validateProblemReport(
            { category: "bug", message: "   " })
            .error === "INVALID_MESSAGE" &&
        validateProblemReport(
            { category: "bug", message: "x".repeat(1001) })
            .error === "INVALID_MESSAGE" &&
        validateProblemReport(
            { category: "bug", message: 42 })
            .error === "INVALID_MESSAGE" &&
        validateProblemReport(
            { category: "match", message: "x",
                matchId: "not-a-uuid" })
            .error === "INVALID_MATCH_ID" &&
        validateProblemReport(null).error === "INVALID_CATEGORY");
    check("P0d 1000-char message is exactly allowed",
        validateProblemReport(
            { category: "other", message: "x".repeat(1000) }).ok);

    // --------------------------------------------------------
    // Seed players
    // --------------------------------------------------------
    async function dbUser(username, stats = {}) {
        const { rows } = await pool.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'x') RETURNING id`,
            [username, `${username}@example.invalid`]);
        const id = rows[0].id;
        if (Object.keys(stats).length) {
            const cols = Object.keys(stats);
            await pool.query(
                `UPDATE users SET ${cols.map(
                    (c, i) => `${c} = $${i + 2}`).join(", ")}
                 WHERE id = $1`,
                [id, ...cols.map((c) => stats[c])]);
        }
        return id;
    }

    const hero = await dbUser("HeroPlayer1", {
        wins: 7, losses: 3, matches_played: 12,
        current_streak: 2, best_streak: 5,
        total_winnings: 1234567, highest_stake: 500000,
        rating: 1234, level: 6, exp: 5432
    });
    const stranger = await dbUser("StrangerRocks42");
    const friend = await dbUser("FriendlyFace99");
    const rookie = await dbUser("RookieNew1");
    const other = await dbUser("OtherReporter1");
    const capped = await dbUser("CappedReporter1");

    await pool.query(
        `INSERT INTO friendships
             (requester_id, addressee_id, status, accepted_at)
         VALUES ($1, $2, 'ACCEPTED', NOW())`,
        [hero, friend]);

    // 13 FINISHED for hero: newest a draw (winner NULL), then
    // 12 decided, newest-first form W L W W L W L W W L W L.
    // Opponents alternate friend/stranger starting with friend
    // on the newest decided match.
    const formPattern =
        ["W", "L", "W", "W", "L", "W", "L", "W", "W", "L",
            "W", "L"];
    const matchIds = [];

    async function seedMatch({ opponent, winner, hoursAgo,
        status = "FINISHED" }) {
        const { rows } = await pool.query(
            `INSERT INTO matches
                 (mode, entry_fee, pot_amount, status, winner_id,
                  finished_at)
             VALUES ('1V1', 100000, 180000, $1, $2,
                     NOW() - ($3 || ' hours')::interval)
             RETURNING id, finished_at`,
            [status, winner, String(hoursAgo)]);
        const matchId = rows[0].id;
        await pool.query(
            `INSERT INTO match_players
                 (match_id, user_id, seat_number,
                  rating_before, rating_after, xp_awarded)
             VALUES ($1, $2, 1, 1200, 1216, 40),
                    ($1, $3, 2, 1200, 1184, 10)`,
            [matchId, hero, opponent]);
        return { id: matchId, finishedAt: rows[0].finished_at };
    }

    const draw = await seedMatch({
        opponent: stranger, winner: null, hoursAgo: 1 });
    matchIds.push(draw.id);
    for (let i = 0; i < formPattern.length; i += 1) {
        const opponent = i % 2 === 0 ? friend : stranger;
        const winner = formPattern[i] === "W" ? hero : opponent;
        const seeded = await seedMatch({
            opponent, winner, hoursAgo: 2 + i });
        matchIds.push(seeded.id);
    }
    // Never counted: not finished.
    await seedMatch({ opponent: stranger, winner: null,
        hoursAgo: 0, status: "WAITING" });
    await seedMatch({ opponent: stranger, winner: hero,
        hoursAgo: 0, status: "CANCELLED" });

    // --------------------------------------------------------
    section("database: history pagination + masking");
    // --------------------------------------------------------

    {
        const page1 = await RankingService.getMatchHistory(
            pool, hero, { limit: 5, offset: 0 });
        check("H1 first page: 5 rows, total 13, hasMore",
            page1.history.length === 5 && page1.total === 13 &&
            page1.hasMore === true && page1.offset === 0 &&
            page1.limit === 5,
            JSON.stringify({ total: page1.total }));
        check("H2 newest first (draw on top, won=false)",
            page1.history[0].matchId === draw.id &&
            page1.history[0].won === false);
        check("H2b Step 214: wonTotal + void + startedAt",
            page1.wonTotal === 7 &&
            page1.history[0].void === true &&
            page1.history[1].void === false &&
            "startedAt" in page1.history[0],
            JSON.stringify({ wonTotal: page1.wonTotal }));
        check("H3 stranger opponent masked first3+###",
            page1.history[0].opponent === "Str###" &&
            page1.history[0].opponentMasked === true,
            page1.history[0].opponent);
        check("H4 friend opponent stays full",
            page1.history[1].opponent === "FriendlyFace99" &&
            page1.history[1].opponentMasked === false,
            page1.history[1].opponent);
        check("H5 row shape keeps the old fields",
            ["matchId", "playedAt", "opponent", "opponentId",
                "won", "entryFeeUnits", "potUnits",
                "ratingBefore", "ratingAfter", "ratingDelta",
                "xpAwarded"].every(
                (k) => k in page1.history[0]) &&
            page1.history[0].ratingDelta === 16);

        const page2 = await RankingService.getMatchHistory(
            pool, hero, { limit: 5, offset: 5 });
        const page3 = await RankingService.getMatchHistory(
            pool, hero, { limit: 5, offset: 10 });
        const walked = [...page1.history, ...page2.history,
            ...page3.history].map((h) => h.matchId);
        check("H6 pages concatenate: 13 unique, seeded order",
            walked.length === 13 &&
            new Set(walked).size === 13 &&
            JSON.stringify(walked) === JSON.stringify(matchIds));
        check("H7 last page hasMore=false",
            page3.history.length === 3 && page3.hasMore === false &&
            page2.hasMore === true);

        const beyond = await RankingService.getMatchHistory(
            pool, hero, { limit: 5, offset: 100 });
        check("H8 offset beyond end: empty, total honest",
            beyond.history.length === 0 && beyond.total === 13 &&
            beyond.hasMore === false && beyond.offset === 100);

        const clamped = await RankingService.getMatchHistory(
            pool, hero, { limit: 9999, offset: -3 });
        check("H9 limit clamps to 50, offset floors to 0",
            clamped.limit === 50 && clamped.offset === 0 &&
            clamped.history.length === 13);
        const garbled = await RankingService.getMatchHistory(
            pool, hero, { limit: "banana", offset: "x" });
        check("H10 garbled params read as defaults",
            garbled.limit === 20 && garbled.offset === 0 &&
            garbled.history.length === 13);
        const defaults = await RankingService.getMatchHistory(
            pool, hero);
        check("H11 no options: default page still works",
            defaults.limit === 20 && defaults.total === 13 &&
            Array.isArray(defaults.history));

        const nobody = await RankingService.getMatchHistory(
            pool, "");
        check("H12 empty userId: empty page, no throw",
            nobody.history.length === 0 && nobody.total === 0 &&
            nobody.wonTotal === 0 &&
            nobody.hasMore === false);
        const rookiePage = await RankingService.getMatchHistory(
            pool, rookie, { limit: 10, offset: 0 });
        check("H13 rookie history honestly empty",
            rookiePage.history.length === 0 &&
            rookiePage.total === 0 &&
            rookiePage.hasMore === false);
    }

    // --------------------------------------------------------
    section("database: your-game aggregates");
    // --------------------------------------------------------

    {
        const game = await RankingService.getYourGame(pool, hero);
        check("Y1 stored record verbatim",
            game.matchesPlayed === 12 && game.wins === 7 &&
            game.losses === 3 && game.rating === 1234 &&
            game.level === 6 && game.xp === 5432 &&
            game.currentStreak === 2 && game.bestStreak === 5 &&
            game.totalWinningsUnits === 1234567 &&
            game.highestStakeUnits === 500000,
            JSON.stringify(game));
        check("Y2 winRate is a 0..1 fraction",
            game.winRate === 0.7, String(game.winRate));
        check("Y3 recentForm newest 10 decided, draw excluded",
            JSON.stringify(game.recentForm) ===
                JSON.stringify(formPattern.slice(0, 10)),
            game.recentForm.join(""));
        check("Y4 lastPlayedAt is the newest finished (draw)",
            game.lastPlayedAt ===
                draw.finishedAt.toISOString(),
            String(game.lastPlayedAt));

        const fresh = await RankingService.getYourGame(
            pool, rookie);
        check("Y5 rookie: null winRate/highestStake/lastPlayed",
            fresh.winRate === null &&
            fresh.highestStakeUnits === null &&
            fresh.lastPlayedAt === null &&
            fresh.matchesPlayed === 0 &&
            fresh.totalWinningsUnits === 0 &&
            JSON.stringify(fresh.recentForm) === "[]",
            JSON.stringify(fresh));

        check("Y6 unknown user resolves null",
            await RankingService.getYourGame(pool,
                "00000000-0000-4000-8000-0000000000ff") === null &&
            await RankingService.getYourGame(pool, "") === null);
    }

    // --------------------------------------------------------
    section("database: report a problem");
    // --------------------------------------------------------

    {
        const filed = await SupportService.reportProblem(
            pool, hero, {
                category: "payment",
                message: "  My topup did not arrive.  "
            });
        check("P1 report filed RECEIVED with receipt shape",
            filed.ok === true &&
            filed.report.category === "payment" &&
            filed.report.status === "RECEIVED" &&
            typeof filed.report.id === "string" &&
            typeof filed.report.createdAt === "string",
            JSON.stringify(filed));
        check("P2 receipt echoes no message, no user id",
            !("message" in filed.report) &&
            !JSON.stringify(filed).includes(hero) &&
            !JSON.stringify(filed)
                .includes("topup did not arrive"));

        const stored = await pool.query(
            `SELECT message, match_id, status
             FROM problem_reports WHERE id = $1`,
            [filed.report.id]);
        check("P3 stored trimmed, match_id null",
            stored.rows[0].message ===
                "My topup did not arrive." &&
            stored.rows[0].match_id === null &&
            stored.rows[0].status === "RECEIVED");

        // matchId with no matches row: accepted (no FK).
        const orphanMatch =
            "11111111-1111-4111-8111-111111111111";
        const withMatch = await SupportService.reportProblem(
            pool, hero, {
                category: "match",
                message: "Opponent stalled every shot.",
                matchId: orphanMatch
            });
        check("P4 matchId without a matches row still files",
            withMatch.ok === true, JSON.stringify(withMatch));

        check("P5 service refusals carry codes + human message",
            (await SupportService.reportProblem(pool, hero,
                { category: "nope", message: "x" }))
                .error === "INVALID_CATEGORY" &&
            (await SupportService.reportProblem(pool, hero,
                { category: "bug", message: "" }))
                .error === "INVALID_MESSAGE");

        const mine = await SupportService.myReports(pool, hero);
        check("P6 my-reports: own, newest first, with message",
            mine.length === 2 &&
            mine[0].id === withMatch.report.id &&
            mine[0].matchId === orphanMatch &&
            mine[1].message === "My topup did not arrive." &&
            mine.every((r) => !("userId" in r) &&
                !("user_id" in r)),
            JSON.stringify(mine.map((r) => r.category)));

        const others = await SupportService.myReports(
            pool, other);
        check("P7 another player sees none of hero's reports",
            others.length === 0);

        // Rate limit: 4 recent + 1 old seeded for `other`;
        // the 5th in the hour files, the 6th is refused.
        for (let i = 0; i < PROBLEM_REPORT_LIMIT - 1; i += 1) {
            await pool.query(
                `INSERT INTO problem_reports
                     (user_id, category, message, created_at)
                 VALUES ($1, 'bug', $2,
                         NOW() - ($3 || ' minutes')::interval)`,
                [other, `recent ${i}`, String(5 + i)]);
        }
        await pool.query(
            `INSERT INTO problem_reports
                 (user_id, category, message, created_at)
             VALUES ($1, 'bug', 'old one',
                     NOW() - INTERVAL '2 hours')`,
            [other]);
        const fifth = await SupportService.reportProblem(
            pool, other,
            { category: "bug", message: "fifth this hour" });
        check("P8 5th report in the hour files (old not counted)",
            fifth.ok === true, JSON.stringify(fifth));
        const sixth = await SupportService.reportProblem(
            pool, other,
            { category: "bug", message: "sixth this hour" });
        check("P9 6th report in the hour is RATE_LIMITED",
            sixth.ok === false && sixth.error === "RATE_LIMITED" &&
            typeof sixth.message === "string" &&
            sixth.message.includes("5 reports"),
            JSON.stringify(sixth));
        const otherCount = await pool.query(
            `SELECT COUNT(*)::int AS n FROM problem_reports
             WHERE user_id = $1`, [other]);
        check("P10 refused report stored nothing",
            otherCount.rows[0].n === PROBLEM_REPORT_LIMIT + 1);

        // Cap: 25 old reports -> newest 20 only.
        for (let i = 0; i < 25; i += 1) {
            await pool.query(
                `INSERT INTO problem_reports
                     (user_id, category, message, created_at)
                 VALUES ($1, 'other', $2,
                         NOW() - INTERVAL '1 day' -
                         ($3 || ' minutes')::interval)`,
                [capped, `cap ${i}`, String(i)]);
        }
        const cappedList = await SupportService.myReports(
            pool, capped);
        check("P11 my-reports capped at 20, newest first",
            cappedList.length === MY_REPORTS_LIMIT &&
            cappedList[0].message === "cap 0" &&
            cappedList[19].message === "cap 19");
    }

    // --------------------------------------------------------
    section("database: migration 079 shape");
    // --------------------------------------------------------

    {
        const sql = read(
            "database/migrations/079_problem_reports.sql");
        await pool.query(sql);
        await pool.query(sql);
        check("M1 migration re-runs as a no-op (twice)", true);

        const refuses = async (label, query, params) => {
            try {
                await pool.query(query, params);
                check(label, false, "insert unexpectedly worked");
            } catch {
                check(label, true);
            }
        };
        await refuses("M2 bad category refused by check",
            `INSERT INTO problem_reports
                 (user_id, category, message)
             VALUES ($1, 'money', 'x')`, [hero]);
        await refuses("M3 over-long message refused by check",
            `INSERT INTO problem_reports
                 (user_id, category, message)
             VALUES ($1, 'bug', $2)`,
            [hero, "x".repeat(1001)]);
        await refuses("M4 invented status refused by check",
            `INSERT INTO problem_reports
                 (user_id, category, message, status)
             VALUES ($1, 'bug', 'x', 'RESOLVED')`, [hero]);

        const temp = await dbUser("TempReporter1");
        await SupportService.reportProblem(pool, temp,
            { category: "account", message: "delete me" });
        await pool.query(
            "DELETE FROM users WHERE id = $1", [temp]);
        const left = await pool.query(
            `SELECT COUNT(*)::int AS n FROM problem_reports
             WHERE user_id = $1`, [temp]);
        check("M5 deleting the user cascades their reports",
            left.rows[0].n === 0);
    }

    // --------------------------------------------------------
    section("routes: profile + support");
    // --------------------------------------------------------

    {
        const express = (await import("express")).default;
        const jwt = (await import("jsonwebtoken")).default;
        const app = express();
        app.use(express.json());
        app.use("/api/profile", profileRoutes);
        app.use("/api/support", createSupportRouter({ db: pool }));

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
            const call = async (path, id, options = {}) => {
                const res = await fetch(`${base}${path}`, {
                    method: options.method || "GET",
                    headers: {
                        "Content-Type": "application/json",
                        ...(id ? { Authorization:
                            `Bearer ${tokenFor(id)}` } : {})
                    },
                    body: options.body
                        ? JSON.stringify(options.body)
                        : undefined
                });
                return { status: res.status,
                    body: await res.json() };
            };

            const anonHistory = await call(
                "/api/profile/history?limit=5&offset=0");
            check("R1 history anon is 401",
                anonHistory.status === 401);
            const hist = await call(
                "/api/profile/history?limit=5&offset=5", hero);
            check("R2 history page shape over HTTP",
                hist.status === 200 && hist.body.success === true &&
                hist.body.history.length === 5 &&
                hist.body.total === 13 &&
                hist.body.hasMore === true &&
                hist.body.offset === 5 && hist.body.limit === 5,
                JSON.stringify(hist.body).slice(0, 200));
            const histGarbled = await call(
                "/api/profile/history?limit=banana&offset=-9",
                hero);
            check("R3 garbled history params clamp, never 500",
                histGarbled.status === 200 &&
                histGarbled.body.limit === 20 &&
                histGarbled.body.offset === 0);

            const anonGame = await call("/api/profile/your-game");
            check("R4 your-game anon is 401",
                anonGame.status === 401);
            const game = await call(
                "/api/profile/your-game", hero);
            check("R5 your-game answers (not swallowed by :userId)",
                game.status === 200 &&
                game.body.yourGame.winRate === 0.7 &&
                game.body.yourGame.recentForm.length === 10 &&
                game.body.yourGame.highestStakeUnits === 500000,
                JSON.stringify(game.body).slice(0, 200));
            const rookieGame = await call(
                "/api/profile/your-game", rookie);
            check("R6 rookie your-game nulls over HTTP",
                rookieGame.status === 200 &&
                rookieGame.body.yourGame.winRate === null &&
                rookieGame.body.yourGame.lastPlayedAt === null);
            const card = await call(
                `/api/profile/${rookie}`, hero);
            check("R7 public card route intact",
                card.status === 200 &&
                card.body.profile.username === "RookieNew1");

            const anonPost = await call(
                "/api/support/report-problem", null, {
                    method: "POST",
                    body: { category: "bug", message: "x" }
                });
            check("R8 report-problem anon is 401",
                anonPost.status === 401);
            const posted = await call(
                "/api/support/report-problem", rookie, {
                    method: "POST",
                    body: { category: "account",
                        message: "I cannot change my name." }
                });
            check("R9 report-problem 201 receipt only",
                posted.status === 201 &&
                posted.body.success === true &&
                posted.body.report.status === "RECEIVED" &&
                !JSON.stringify(posted.body)
                    .includes("cannot change") &&
                !JSON.stringify(posted.body).includes(rookie),
                JSON.stringify(posted.body));
            const badPost = await call(
                "/api/support/report-problem", rookie, {
                    method: "POST",
                    body: { category: "money", message: "x" }
                });
            check("R10 bad category is 400 with human message",
                badPost.status === 400 &&
                badPost.body.error === "INVALID_CATEGORY" &&
                typeof badPost.body.message === "string");
            const limitedPost = await call(
                "/api/support/report-problem", other, {
                    method: "POST",
                    body: { category: "bug", message: "again" }
                });
            check("R11 rate-limited player gets honest 429",
                limitedPost.status === 429 &&
                limitedPost.body.error === "RATE_LIMITED" &&
                typeof limitedPost.body.message === "string",
                JSON.stringify(limitedPost.body));

            const myList = await call(
                "/api/support/my-reports", rookie);
            check("R12 my-reports own only over HTTP",
                myList.status === 200 &&
                myList.body.reports.length === 1 &&
                myList.body.reports[0].message ===
                    "I cannot change my name.");
            const heroList = await call(
                "/api/support/my-reports", hero);
            check("R13 hero list holds hero's two, not rookie's",
                heroList.body.reports.length === 2 &&
                !JSON.stringify(heroList.body)
                    .includes("cannot change"));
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
        `\nTRUST BACKEND: ${passed} passed, ` +
        `${failed} failed (SECTION CRASHED)\n`);
    process.exitCode = 1;
} else {
    console.log(
        `\nTRUST BACKEND: ${passed} passed, ${failed} failed\n`);
    process.exitCode = failed === 0 ? 0 : 1;
}
