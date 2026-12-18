// ============================================================
// CLUB CHAT BLOCK FILTERING (Wave 11, 2026-12-15)
// ============================================================
//
// Step 11 (plan P5) made blocks filter Global Chat
// server-side per viewer, but club chat - a separate
// ChatService instance per club over an in-memory store -
// never got the viewer or the block lookup, so a blocked
// author's club messages still showed. This suite pins the
// fix: one block list (chat_blocks) for both chats.
//
//   * A  service: blocked author's club messages hidden in
//        history for the blocker only, visible to everyone
//        else; a message posted AFTER the block is hidden on
//        the blocker's next refresh (club chat has no live
//        socket announce - the history fetch on open / after
//        posting is every delivery path there is); system
//        lines are never hidden (server speech, the Global
//        Chat rule); unblock restores on refresh; the block
//        is directional; a failing block lookup fails closed;
//        no user id in any club-chat payload
//   * A17-A20 (Step 173, 2026-12-18): club history is a
//        full page of VISIBLE rows despite a block - the
//        shared ChatService.listRecent over-fetch, same as
//        Global Chat
//   * R  routes: GET /api/clubs/:id/chat is filtered for the
//        token's player, POST carries no authorUserId, 401
//        without a token
//   * D  real Postgres (scratch, disposable): ClubService
//        wired exactly as server.js wires it (getAccount SQL
//        + the shared PostgresChatStore block lookup), a
//        block made through the Global Chat service hides
//        the author in club chat, unblock restores
//   * S  source: server.js shares one chatStore between the
//        Global Chat service and club chat's block lookup;
//        listChat passes the viewer; the client renders club
//        chat with textContent and no innerHTML
//
// The DB section skips cleanly without a disposable
// database; the run then reports the skip, not a pass.
//
// Run: node server/tests/ClubChatBlockTest.js
//      npm test -- --filter=ClubChatBlock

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

console.log("\nCLUB CHAT BLOCK FILTERING\n");

// A club-chat payload must never carry one of these. (The
// club object itself lists member userIds - that is the
// pre-existing club shape, not a chat payload; only chat
// history / post results are checked here.)
const FORBIDDEN_KEYS =
    ["authorUserId", "userId", "user_id", "blockerId",
        "blockedId", "balance", "wallet", "secret", "token"];
const hasForbiddenKey = (value) => {
    const text = JSON.stringify(value);
    return FORBIDDEN_KEYS.some((k) => text.includes(`"${k}"`));
};

const bodies = (history) =>
    history.messages.map((m) => m.body);

// ============================================================
// DATABASE - scratch only (ChatModerationTest shape: create,
// then try { migrate; redirect; all work } finally { end
// pools; cleanup }, so the scratch database reaches its
// cleanup on every path)
// ============================================================

let dbError = null;
let pool = null;
let appPool = null;

{
    const permission = await checkCreateDatabasePermission();

    if (!permission.ok) {
        // Skipped, not passed: exit 2 BEFORE any create, so
        // the exit can never skip a cleanup.
        console.log(`\n  DB section SKIPPED - ${permission.reason}\n`);
        console.log(
            "  NOTE: the DB section did not run - no disposable " +
            "database was available. The Postgres claims (one " +
            "chat_blocks list filtering club chat end to end) " +
            "are NOT verified by this run.\n");
        process.exit(2);
    }
}

const scratch = scratchDatabaseName();
assertNotProduction(scratch);
console.log(`  scratch database : ${scratch}`);
console.log("  production       : REFUSED");

await createScratchDatabase(scratch);

// Wave 11 merge fix (2026-12-15): ScratchIdentityGateTest
// G4 flag shape. This suite's finally imports
// config/database.js to end the application pool, but a
// catch sits between the try and the finally, so it is
// not the 13 Dec try/finally shape; the flag proves the
// redirect happened before that import can build a pool
// from inherited DB_*.
let redirected = false;

try {

    await migrateScratchDatabase(scratch);
    redirectProcessToScratch(scratch);
    redirected = true;

    // ---- IMPORTED AFTER THE REDIRECT, INSIDE THE TRY ----
    const { default: ClubService } =
        await import("../services/ClubService.js");
    const { default: ChatService, PostgresChatStore } =
        await import("../services/ChatService.js");
    const { createClubsRouter } =
        await import("../routes/clubs.routes.js");

    pool = await scratchPool(scratch);

    // ========================================================
    // A. SERVICE - in-memory blocks, same lookup shape
    // ========================================================

    section("service: blocks filter club chat per viewer");

    {
        const accounts = new Map([
            ["blocker", "Blocker"],
            ["author", "Author"],
            ["other", "Other"],
            ["rival", "Rival"]
        ].map(([id, username]) => [id, {
            username,
            created_at: new Date("2026-01-01"),
            matches_played: 99
        }]));
        // viewerId -> Set of blocked author ids. The test
        // mutates it the way block / unblock would.
        const blocks = new Map();
        const clubs = new ClubService({
            getAccount: async (userId) =>
                accounts.get(userId) || null,
            getBlockedAuthorIds: async (viewerId) =>
                [...(blocks.get(viewerId) || [])]
        });

        const made = clubs.createClub(
            { ownerId: "blocker", name: "Breakers" });
        const clubId = made.club.id;
        clubs.joinClub(clubId, "author");
        clubs.joinClub(clubId, "other");

        const t0 = Date.parse("2026-12-15T10:00:00Z");
        const posted = await clubs.postChat(
            clubId, "author", "author before block", t0);
        await clubs.postChat(
            clubId, "other", "other before block", t0);
        await clubs.postChat(
            clubId, "blocker", "blocker here", t0);

        check("A1 before any block the blocker sees everyone",
            bodies(await clubs.listChat(clubId, "blocker"))
                .join("|") ===
                "author before block|other before block|blocker here");
        check("A2 the post result carries no authorUserId",
            posted.ok === true && !hasForbiddenKey(posted),
            JSON.stringify(posted));

        blocks.set("blocker", new Set(["author"]));

        const forBlocker = await clubs.listChat(clubId, "blocker");
        check("A3 blocked author's history is hidden for the blocker",
            !bodies(forBlocker).includes("author before block"),
            bodies(forBlocker).join("|"));
        check("A4 non-blocked authors are unaffected",
            bodies(forBlocker).join("|") ===
                "other before block|blocker here",
            bodies(forBlocker).join("|"));
        check("A5 the author still sees their own messages",
            bodies(await clubs.listChat(clubId, "author"))
                .includes("author before block"));
        check("A6 other members still see the blocked author",
            bodies(await clubs.listChat(clubId, "other"))
                .includes("author before block"));
        check("A7 filtered history carries no user id",
            !hasForbiddenKey(forBlocker),
            JSON.stringify(forBlocker).slice(0, 200));

        // Posted after the block: club chat has no live
        // announce, so the next history fetch (open / after
        // posting - the client's only delivery path) is the
        // live check.
        await clubs.postChat(
            clubId, "author", "author after block", t0 + 4000);
        check("A8 a post-block message is hidden on refresh",
            !bodies(await clubs.listChat(clubId, "blocker"))
                .some((b) => b.startsWith("author")),
            bodies(await clubs.listChat(clubId, "blocker")).join("|"));
        check("A9 ... and visible to other members on refresh",
            bodies(await clubs.listChat(clubId, "other"))
                .includes("author after block"));

        // System lines are server speech: never hidden by a
        // block (the Global Chat system / challenge /
        // winning rule).
        const rivalClub = clubs.createClub(
            { ownerId: "rival", name: "Sharks" });
        const thrown = clubs.throwChallenge({
            fromClubId: clubId,
            toClubId: rivalClub.club.id,
            byUserId: "author",
            format: "duel"
        });
        clubs.acceptChallenge(thrown.challenge.id, "rival");
        await clubs.recordChallengeResult(thrown.challenge.id, clubId);
        const withSystem = await clubs.listChat(clubId, "blocker");
        check("A10 system lines stay visible to the blocker",
            withSystem.messages.some((m) =>
                m.kind === "system" && /beat/.test(m.body)) &&
            !bodies(withSystem).some((b) => b.startsWith("author")),
            bodies(withSystem).join("|"));

        blocks.delete("blocker");
        check("A11 unblock restores the author on refresh",
            bodies(await clubs.listChat(clubId, "blocker"))
                .filter((b) => b.startsWith("author")).length === 2,
            bodies(await clubs.listChat(clubId, "blocker")).join("|"));

        // Directional: the author blocking the blocker does
        // not hide the author from the blocker.
        blocks.set("author", new Set(["blocker"]));
        check("A12 a block hides only in the blocker's direction",
            bodies(await clubs.listChat(clubId, "blocker"))
                .includes("author before block") &&
            !bodies(await clubs.listChat(clubId, "author"))
                .includes("blocker here"));
        blocks.clear();

        check("A13 a non-member is still refused, block or not",
            (await clubs.listChat(clubId, "rival")).error ===
                "NOT_A_MEMBER");
    }

    section("service: wiring edges");

    {
        // A bare ClubService (no lookup injected, the old
        // unit-test shape) still constructs and serves
        // unfiltered history - production wiring is pinned
        // in section S instead of by crashing here.
        const bare = new ClubService({
            getAccount: async () => ({
                username: "Solo",
                created_at: new Date("2026-01-01"),
                matches_played: 99
            })
        });
        const made = bare.createClub(
            { ownerId: "solo", name: "Solo Club" });
        await bare.postChat(
            made.club.id, "solo", "hello club",
            Date.parse("2026-12-15T10:00:00Z"));
        check("A14 no lookup injected: history still served",
            bodies(await bare.listChat(made.club.id, "solo"))
                .join("|") === "hello club");

        let threw = false;
        try {
            new ClubService({
                getAccount: async () => null,
                getBlockedAuthorIds: "not a function"
            });
        } catch {
            threw = true;
        }
        check("A15 a non-function lookup is refused up front", threw);

        // Fail closed: if the block lookup errors, the
        // history read errors with it (route: 503) rather
        // than serving a blocked author's messages.
        const broken = new ClubService({
            getAccount: async () => ({
                username: "Solo",
                created_at: new Date("2026-01-01"),
                matches_played: 99
            }),
            getBlockedAuthorIds: async () => {
                throw new Error("lookup down");
            }
        });
        const brokenClub = broken.createClub(
            { ownerId: "solo", name: "Broken Club" });
        let rejected = false;
        try {
            await broken.listChat(brokenClub.club.id, "solo");
        } catch {
            rejected = true;
        }
        check("A16 a failing block lookup fails closed", rejected);
    }

    section("service: full visible page despite a block " +
        "(Step 173)");

    {
        const accounts = new Map([
            ["blocker", "Blocker"],
            ["author", "Author"],
            ["other", "Other"]
        ].map(([id, username]) => [id, {
            username,
            created_at: new Date("2026-01-01"),
            matches_played: 99
        }]));
        const blocks = new Map([["blocker", new Set(["author"])]]);
        const clubs = new ClubService({
            getAccount: async (userId) =>
                accounts.get(userId) || null,
            getBlockedAuthorIds: async (viewerId) =>
                [...(blocks.get(viewerId) || [])]
        });
        const made = clubs.createClub(
            { ownerId: "blocker", name: "Full Page Club" });
        const clubId = made.club.id;
        clubs.joinClub(clubId, "author");
        clubs.joinClub(clubId, "other");

        // 60 visible rows, then 40 from the blocked author:
        // fetching only the newest 50 then filtering (the
        // old defect) left the blocker 10 rows. 13 s spacing
        // keeps each author inside 1-per-3s and 5-per-minute.
        let t = Date.parse("2026-12-18T10:00:00Z");
        for (let i = 1; i <= 60; i += 1) {
            await clubs.postChat(clubId, "other",
                `club visible ${i}`, t);
            t += 13_000;
        }
        for (let i = 1; i <= 40; i += 1) {
            await clubs.postChat(clubId, "author",
                `club blocked ${i}`, t);
            t += 13_000;
        }

        const forBlocker = await clubs.listChat(clubId, "blocker");
        check("A17 blocker gets a full visible club page",
            forBlocker.messages.length === 50 &&
            !bodies(forBlocker).some(
                (b) => b.startsWith("club blocked")),
            `len=${forBlocker.messages.length}`);
        check("A18 club ordering preserved, oldest first",
            bodies(forBlocker)[0] === "club visible 11" &&
            bodies(forBlocker)[49] === "club visible 60",
            bodies(forBlocker).slice(0, 2).join("|"));
        check("A19 the full club page carries no user id",
            !hasForbiddenKey(forBlocker),
            JSON.stringify(forBlocker).slice(0, 200));
        const forOther = await clubs.listChat(clubId, "other");
        check("A20 unblocked member unchanged (newest 50)",
            forOther.messages.length === 50 &&
            bodies(forOther)[0] === "club visible 51" &&
            bodies(forOther)[49] === "club blocked 40",
            bodies(forOther).slice(0, 2).join("|"));
    }

    // ========================================================
    // R. ROUTES - the token's player is the viewer
    // ========================================================

    section("routes: GET chat filtered, POST carries no id");

    {
        const express = (await import("express")).default;
        const jwt = (await import("jsonwebtoken")).default;

        const blocks = new Map([["blocker", new Set(["author"])]]);
        const clubs = new ClubService({
            getAccount: async (userId) => ({
                username: userId,
                created_at: new Date("2026-01-01"),
                matches_played: 99
            }),
            getBlockedAuthorIds: async (viewerId) =>
                [...(blocks.get(viewerId) || [])]
        });
        const made = clubs.createClub(
            { ownerId: "blocker", name: "Routers" });
        const clubId = made.club.id;
        clubs.joinClub(clubId, "author");
        // The route posts on the real clock, so seed in the
        // recent past or the rate limiter refuses the POST.
        const t0 = Date.now() - 10_000;
        await clubs.postChat(clubId, "author", "route secret", t0);
        await clubs.postChat(clubId, "blocker", "route hello", t0);

        const app = express();
        app.use(express.json());
        app.use("/api/clubs", createClubsRouter({ clubs }));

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
            const call = async (path,
                { method = "GET", id, body } = {}) => {
                const res = await fetch(`${base}${path}`, {
                    method,
                    headers: {
                        "Content-Type": "application/json",
                        ...(id
                            ? { Authorization:
                                `Bearer ${tokenFor(id)}` }
                            : {})
                    },
                    body: body
                        ? JSON.stringify(body) : undefined
                });
                return { status: res.status, body: await res.json() };
            };

            const denied = await call(`/api/clubs/${clubId}/chat`);
            check("R1 no token is 401", denied.status === 401);

            const forBlocker = await call(
                `/api/clubs/${clubId}/chat`, { id: "blocker" });
            check("R2 the blocker's history hides the author",
                forBlocker.status === 200 &&
                forBlocker.body.success === true &&
                bodies(forBlocker.body).join("|") === "route hello",
                JSON.stringify(forBlocker.body).slice(0, 200));
            check("R3 the history response carries no user id",
                !hasForbiddenKey(forBlocker.body),
                JSON.stringify(forBlocker.body).slice(0, 200));

            const forAuthor = await call(
                `/api/clubs/${clubId}/chat`, { id: "author" });
            check("R4 the author sees the full history",
                bodies(forAuthor.body).join("|") ===
                    "route secret|route hello",
                bodies(forAuthor.body).join("|"));

            const posted = await call(`/api/clubs/${clubId}/chat`, {
                method: "POST",
                id: "author",
                body: { text: "route again" }
            });
            check("R5 POST returns the message, no authorUserId",
                posted.status === 200 &&
                posted.body.message.body === "route again" &&
                !hasForbiddenKey(posted.body),
                JSON.stringify(posted.body).slice(0, 200));

            const refreshed = await call(
                `/api/clubs/${clubId}/chat`, { id: "blocker" });
            check("R6 the new message stays hidden on refresh",
                bodies(refreshed.body).join("|") === "route hello",
                bodies(refreshed.body).join("|"));
        } finally {
            await new Promise((resolve) => server.close(resolve));
        }
    }

    // ========================================================
    // D. POSTGRES - one chat_blocks list, both chats
    // ========================================================

    section("database: a Global Chat block hides club chat");

    {
        let dbUserSeq = 0;
        async function dbUser(prefix) {
            dbUserSeq += 1;
            const { rows } = await pool.query(
                `INSERT INTO users (username, email, password_hash)
                 VALUES ($1, $2, 'x') RETURNING id, username`,
                [`${prefix}${dbUserSeq}`,
                    `${prefix}${dbUserSeq}@example.invalid`]);
            const id = rows[0].id;
            // A veteran: no new-account gate can refuse a
            // post here.
            await pool.query(
                `UPDATE users SET created_at =
                    NOW() - INTERVAL '30 days',
                    matches_played = 20 WHERE id = $1`, [id]);
            return { id, username: rows[0].username };
        }

        const blocker = await dbUser("ccblocker");
        const author = await dbUser("ccauthor");
        const other = await dbUser("ccother");

        // Wired exactly as server.js wires it: one shared
        // PostgresChatStore for the Global Chat service and
        // club chat's block lookup.
        const chatStore = new PostgresChatStore(pool);
        const globalChat = new ChatService({ store: chatStore });
        const clubs = new ClubService({
            getAccount: async (userId) => {
                const { rows } = await pool.query(
                    `SELECT username, created_at, matches_played
                       FROM users WHERE id = $1`,
                    [userId]
                );
                return rows[0] || null;
            },
            getBlockedAuthorIds: (viewerId) =>
                chatStore.getBlockedAuthorIds(viewerId)
        });

        const made = clubs.createClub(
            { ownerId: blocker.id, name: "Pg Breakers" });
        const clubId = made.club.id;
        clubs.joinClub(clubId, author.id);
        clubs.joinClub(clubId, other.id);

        const t0 = Date.now();
        await clubs.postChat(
            clubId, author.id, "pg author line", t0);
        await clubs.postChat(
            clubId, other.id, "pg other line", t0);

        check("D1 before the block, club history shows both",
            bodies(await clubs.listChat(clubId, blocker.id))
                .join("|") === "pg author line|pg other line",
            bodies(await clubs.listChat(clubId, blocker.id))
                .join("|"));

        // The block is made the Global Chat way: by
        // username, through the global service.
        const blocked = await globalChat.blockUser({
            blockerId: blocker.id, username: author.username
        });
        check("D2 the global block is recorded",
            blocked.ok === true && blocked.blocked === true,
            JSON.stringify(blocked));

        const rows = await pool.query(
            `SELECT COUNT(*)::int AS n FROM chat_blocks
              WHERE blocker_id = $1 AND blocked_id = $2`,
            [blocker.id, author.id]);
        check("D3 exactly one chat_blocks row, no new table",
            rows.rows[0].n === 1);

        check("D4 club history now hides the author for the blocker",
            bodies(await clubs.listChat(clubId, blocker.id))
                .join("|") === "pg other line",
            bodies(await clubs.listChat(clubId, blocker.id))
                .join("|"));
        check("D5 other members still see the author in club chat",
            bodies(await clubs.listChat(clubId, other.id))
                .includes("pg author line"));

        await clubs.postChat(
            clubId, author.id, "pg author again", t0 + 4000);
        check("D6 a post-block club message stays hidden",
            bodies(await clubs.listChat(clubId, blocker.id))
                .join("|") === "pg other line",
            bodies(await clubs.listChat(clubId, blocker.id))
                .join("|"));

        const unblocked = await globalChat.unblockUser({
            blockerId: blocker.id, username: author.username
        });
        check("D7 the global unblock succeeds",
            unblocked.ok === true && unblocked.blocked === false,
            JSON.stringify(unblocked));
        check("D8 unblock restores club history on refresh",
            bodies(await clubs.listChat(clubId, blocker.id))
                .join("|") ===
                "pg author line|pg other line|pg author again",
            bodies(await clubs.listChat(clubId, blocker.id))
                .join("|"));
    }

    // ========================================================
    // S. SOURCE - the production wiring, read as text
    // ========================================================

    section("source: server wiring and client rendering");

    {
        const server = read("server/server.js");
        const clubService = read("server/services/ClubService.js");
        const clubsView = read("src/game3d/ui/ClubsView.js");

        check("S1 server.js declares one shared chatStore",
            server.includes(
                "const chatStore = new PostgresChatStore(pgPool);"));
        check("S2 club chat's lookup binds to that store",
            server.includes("getBlockedAuthorIds: (viewerId) =>") &&
            server.includes(
                "chatStore.getBlockedAuthorIds(viewerId)"));
        check("S3 Global Chat uses the same store instance",
            /const chatService = new ChatService\(\{[\s\S]*?store: chatStore[\s\S]*?\}\);/
                .test(server));
        check("S4 listChat passes the member as the viewer",
            clubService.includes(
                ".listRecent({ viewerId: userId })"));
        check("S5 the in-memory store answers the lookup",
            clubService.includes(
                "async getBlockedAuthorIds(viewerId)"));
        check("S6 postChat strips the internal authorUserId",
            clubService.includes(
                "const { authorUserId, ...rest } = result;"));
        check("S7 the client renders club chat as text only",
            clubsView.includes("node.textContent = message.body") &&
            !clubsView.includes("innerHTML"));
        check("S8 no new migration was added for this",
            !fs.readdirSync(path.join(REPO_ROOT,
                "database/migrations"))
                .some((name) => /club.*block|block.*club/i
                    .test(name)));
    }

} catch (error) {
    dbError = error;
} finally {

    // End BOTH pools before dropping the scratch database
    // (ChatModerationTest pattern).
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
        `\nCLUB CHAT BLOCK: ${passed} passed, ` +
        `${failed} failed (SECTION CRASHED)\n`);
    process.exitCode = 1;
} else {
    console.log(
        `\nCLUB CHAT BLOCK: ${passed} passed, ${failed} failed\n`);
    process.exitCode = failed === 0 ? 0 : 1;
}
