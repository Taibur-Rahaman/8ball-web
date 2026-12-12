// ============================================================
// LEADERBOARD POSITION (2026-12-07)
// ============================================================
//
// GET /api/profile/leaderboard now also returns `me`: the
// caller's own place on the ladder, so the screen can pin "you"
// to the bottom even when you are on another page.
//
// The one thing that matters is that this number is the SAME one
// the pages give. So this test builds a ladder with tied ratings
// (where a sloppy count goes wrong), pages through it the way the
// screen does - with a page size small enough that ties straddle
// page boundaries - and checks every player's counted position
// against the row the pages put them on.
//
// Runs in a disposable scratch database, created, migrated and
// dropped here. Never touches the application database.
//
// Run: node server/tests/LeaderboardPositionTest.js

import "dotenv/config";

import { readFileSync } from "node:fs";

import { withScratchDatabase, scratchPool } from
    "./support/scratchDatabase.js";

import RankingService from "../services/RankingService.js";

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

console.log("\nLEADERBOARD POSITION\n");

// ------------------------------------------------------------
section("A. the route asks only for the caller's own place");
// ------------------------------------------------------------

{
    const routes = readFileSync(
        new URL("../routes/profile.routes.js", import.meta.url), "utf8")
        .split("\n")
        .filter((l) => !l.trim().startsWith("//"))
        .join("\n");

    // From this route to the next one.
    const start = routes.indexOf('router.get("/leaderboard"');
    const handler = start === -1 ? "" : routes.slice(
        start, routes.indexOf("router.", start + 10));

    check("A1 the leaderboard handler was found", handler.length > 0);

    check("A2 the position is counted for req.userId - the token's "
        + "subject",
        /getLeaderboardPosition\(\s*pool,\s*req\.userId\s*\)/
            .test(handler));

    check("A3 never for an id taken from the query or the body",
        !/getLeaderboardPosition\([^)]*req\.(query|body|params)/
            .test(handler));

    check("A4 and it is sent as `me` beside the page",
        /\.\.\.board,\s*me\b/.test(handler));
}

// ------------------------------------------------------------
// B-D need a real database: ORDER BY and COUNT must agree in SQL.
// ------------------------------------------------------------

await withScratchDatabase(async (name) => {

    const db = scratchPool(name);

    try {

        section("B. a ladder with ties");

        // Ratings with deliberate ties: three players on 1500
        // and two on 1200. The id tie-break decides their order,
        // and ids are random UUIDs, so a count that ignored the
        // tie-break would be wrong about half the time.
        const ratings = [
            1800, 1500, 1500, 1500, 1350, 1200, 1200, 1100, 1000, 950
        ];

        const ids = [];

        for (const [k, rating] of ratings.entries()) {

            const made = await db.query(
                `INSERT INTO users (username, email, password_hash, rating)
                 VALUES ($1, $2, 'not-a-real-hash', $3)
                 RETURNING id`,
                [`lb_${k}_${Date.now() % 100000}`,
                    `lb_${k}_${Date.now()}@test.local`, rating]);

            ids.push(made.rows[0].id);

        }

        check("B1 the ladder was seeded", ids.length === ratings.length);

        // Page through exactly as the screen does: pages of 3, so
        // the 1500 tie straddles pages 1 and 2.
        const fromPages = new Map();

        for (let page = 1; page < 20; page += 1) {

            const board = await RankingService.getLeaderboard(db, {
                page, pageSize: 3
            });

            for (const row of board.entries) {
                fromPages.set(row.id, row.position);
            }

            if (!board.hasMore) {
                break;
            }

        }

        // Only users this test made, plus anyone the migrations
        // seeded: compare every ranked user we know of.
        check("B2 paging reached every seeded player",
            ids.every((id) => fromPages.has(id)));

        section("C. every counted position matches the pages");

        let agree = 0;
        const disagreements = [];

        for (const id of ids) {

            const mine = await RankingService.getLeaderboardPosition(
                db, id);

            if (mine && mine.position === fromPages.get(id)) {
                agree += 1;
            } else {
                disagreements.push(
                    `${id.slice(0, 8)} counted ${mine && mine.position}` +
                    ` paged ${fromPages.get(id)}`);
            }

        }

        check("C1 all ten positions agree with the paged ladder",
            agree === ids.length, disagreements.join("; "));

        const top = await RankingService.getLeaderboardPosition(
            db, ids[0]);

        check("C2 it returns the public profile beside the number",
            top && top.id === ids[0] && top.rating === 1800 &&
            typeof top.username === "string");

        check("C3 and nothing private",
            top && !("email" in top) && !("password_hash" in top) &&
            !("passwordHash" in top));

        // The three 1500s occupy consecutive places in id order.
        const tied = await Promise.all(ids.slice(1, 4).map((id) =>
            RankingService.getLeaderboardPosition(db, id)));

        const tiedPositions = tied.map((t) => t.position)
            .slice().sort((a, b) => a - b);

        check("C4 tied ratings take consecutive, distinct places",
            tiedPositions[1] === tiedPositions[0] + 1 &&
            tiedPositions[2] === tiedPositions[1] + 1,
            tiedPositions.join(","));

        const byId = ids.slice(1, 4).map((id, k) => ({
            id, position: tied[k].position
        })).sort((a, b) => (a.id < b.id ? -1 : 1));

        check("C5 and within the tie, the smaller id is ahead - the "
            + "pages' own tie-break",
            byId[0].position < byId[1].position &&
            byId[1].position < byId[2].position);

        section("D. off the ladder");

        // users.username is NOT NULL in this schema, so the
        // "username IS NOT NULL" filter both queries share can
        // never exclude anyone today; it is kept for parity with
        // the page query rather than tested with an impossible row.

        check("D3 an unknown id has no place",
            await RankingService.getLeaderboardPosition(
                db, "00000000-0000-4000-8000-000000000000") === null);

        check("D4 a missing or non-string id is refused before SQL",
            await RankingService.getLeaderboardPosition(db, null)
                === null &&
            await RankingService.getLeaderboardPosition(db, 42)
                === null &&
            await RankingService.getLeaderboardPosition(db, "")
                === null);

    } finally {

        await db.end();

    }

});

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
