// ===========================================================
// CHAT REPORT REVIEW QUEUE (Step 201, 2026-12-20)
// ===========================================================
//
// Platform-admin read-only review surface for reported
// messages - the staff half Global reports (chat_reports +
// chat_messages.hidden_at, migration 055) and club reports
// (Step 187, ephemeral in-memory) never had:
//
//   * D  real Postgres (scratch, disposable): Global queue
//        lists only reported messages, distinct-reporter
//        counts, non-null reasons oldest first, hidden
//        flag/hiddenAt, most-reports-then-most-recent
//        ordering, unreported messages absent
//   * C  club half: reported club messages across clubs
//        with clubId, counts/reasons/hidden; empty when no
//        club chat exists; unreported club lines absent
//   * R  routes: GET /api/chat/admin/reports - 401 without
//        a token, 403 NOT_PLATFORM_ADMIN for a non-admin
//        (the admin-mute guard), 200 merged Global+club for
//        an admin, limit clamped (default 50, max 100,
//        garbled reads as default), no clubService wired
//        still answers the Global half
//   * E  adversarial shape: no reporter id/username, no
//        author user id, no email/balance/hidden point in
//        any payload - even seeded with distinctive ids
//   * P  paging/scope (Step 207): offset pages over the
//        merged queue concatenate to the full set with no
//        overlap, hasMore probe, scope=global/club filters,
//        garbled offset/scope read as defaults, offset
//        clamps, non-admin still refused with paging params
//   * Q  per-club filter (Step 209): clubId restricts to
//        that club only (Global + other clubs excluded,
//        clubId wins over scope), unknown club empty,
//        garbled/oversized/repeated clubId empty (never
//        widened, never 500), paging/hasMore exact under
//        the filter, guard unchanged
//   * K  club picker list (Step 211): includeClubs=1 adds
//        only clubs with reported messages (label + counts),
//        absent without the opt-in, guard unchanged,
//        allowlisted (no ids/bodies)
//   * S  source: route declared behind requirePlatformAdmin,
//        server.js wires clubService, no unhide/delete/
//        dismiss action, no new migration
//
// Read-only by design: no unhide/delete/dismiss endpoint
// is invented here. Club reports remain ephemeral (lost on
// restart, like club history) - no migration.
//
// Scratch-DB shape like ClubChatReportTest: create, then
// try { migrate; redirect; all work } finally { end pools;
// cleanup }. Dynamic imports only after the redirect, so
// ApplicationPoolSeveranceTest's scratch exemption applies
// (no static chain to config/database.js, no sever needed).
//
// Run: node server/tests/ChatReportReviewTest.js
//      npm test -- --filter=ChatReportReview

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

console.log("\nCHAT REPORT REVIEW QUEUE\n");

// A review row must never carry one of these, whatever the
// payload (ChatModerationTest list + reporter/author ids).
const FORBIDDEN_KEYS =
    ["skillPoint", "hiddenPoint", "skill_point", "hidden_point",
        "balance", "available", "locked", "wallet", "payout",
        "entryFee", "secret", "token", "password", "email",
        "userId", "user_id", "authorId", "authorUserId",
        "reporterId", "reporter_id", "reporterUsername"];
const hasForbiddenKey = (value) => {
    const text = JSON.stringify(value);
    return FORBIDDEN_KEYS.some((k) => text.includes(`"${k}"`));
};

// ============================================================
// DATABASE - scratch only (ClubChatReportTest shape)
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
            "(persisted Global queue) are NOT verified by " +
            "this run.\n");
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
        default: ChatService,
        PostgresChatStore,
        normalizeReportReviewLimit,
        normalizeReportReviewOffset,
        normalizeReportReviewScope,
        normalizeReportReviewClubId,
        normalizeReportReviewFetchLimit,
        CHAT_REPORT_REVIEW_DEFAULT_LIMIT,
        CHAT_REPORT_REVIEW_MAX_LIMIT,
        CHAT_REPORT_REVIEW_MAX_OFFSET,
        CHAT_REPORT_REVIEW_MAX_FETCH
    } = await import("../services/ChatService.js");
    const { default: ClubService } =
        await import("../services/ClubService.js");
    const { createChatRouter } =
        await import("../routes/chat.routes.js");

    pool = await scratchPool(scratch);

    let userSeq = 0;
    async function dbUser(prefix) {
        userSeq += 1;
        const { rows } = await pool.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'x') RETURNING id, username`,
            [`${prefix}${userSeq}`,
                `${prefix}${userSeq}@example.invalid`]);
        await pool.query(
            `UPDATE users SET created_at =
                NOW() - INTERVAL '30 days',
                matches_played = 20, level = 5
             WHERE id = $1`, [rows[0].id]);
        return { id: rows[0].id, username: rows[0].username };
    }

    const author = await dbUser("crrauthor");
    const rep1 = await dbUser("crrrep");
    const rep2 = await dbUser("crrrep");
    const rep3 = await dbUser("crrrep");
    const quiet = await dbUser("crrquiet");

    const chatService = new ChatService({
        store: new PostgresChatStore(pool)
    });

    // ========================================================
    section("database: Global queue (persisted reports)");
    // ========================================================

    // Seed directly for exact timestamps/hidden state:
    //  - "global worst"   3 reports, hidden, reasons a+b
    //    (one null reason), oldest message
    //  - "global newer"   1 report, visible, newest
    //  - "global older"   1 report, visible, older than newer
    //  - "global quiet"   0 reports - must be absent
    async function seedGlobal(body, hoursAgo, hidden) {
        const { rows } = await pool.query(
            `INSERT INTO chat_messages
                    (channel, user_id, username, body, kind,
                     created_at, hidden_at)
             VALUES ('global', $1, $2, $3, 'message',
                     NOW() - ($4 || ' hours')::interval,
                     CASE WHEN $5 THEN NOW() ELSE NULL END)
             RETURNING id`,
            [author.id, author.username, body,
                String(hoursAgo), hidden]);
        return rows[0].id;
    }
    async function seedReport(messageId, reporter, reason,
            minutesAgo) {
        await pool.query(
            `INSERT INTO chat_reports
                    (message_id, reporter_id, reason, created_at)
             VALUES ($1, $2, $3,
                     NOW() - ($4 || ' minutes')::interval)`,
            [messageId, reporter.id, reason,
                String(minutesAgo)]);
    }

    const worstId = await seedGlobal("global worst", 5, true);
    await seedReport(worstId, rep1, "first reason", 50);
    await seedReport(worstId, rep2, null, 40);
    await seedReport(worstId, rep3, "second reason", 30);
    const newerId = await seedGlobal("global newer", 1, false);
    await seedReport(newerId, rep1, "newer reason", 20);
    const olderId = await seedGlobal("global older", 3, false);
    await seedReport(olderId, rep2, null, 10);
    const quietId = await seedGlobal("global quiet", 0, false);

    {
        const { reports, limit } =
            await chatService.listReportedMessages({});
        check("D1 default limit is the documented default",
            limit === CHAT_REPORT_REVIEW_DEFAULT_LIMIT &&
            limit === 50, `limit=${limit}`);
        check("D2 only reported Global messages are listed",
            reports.length === 3 &&
            !reports.some((r) => r.id === quietId),
            JSON.stringify(reports.map((r) => r.body)));
        check("D3 ordering: most reports, then most recent",
            reports.map((r) => r.body).join("|") ===
                "global worst|global newer|global older",
            reports.map((r) => r.body).join("|"));
        const worst = reports[0];
        check("D4 worst row: scope/id/author/body/kind",
            worst.scope === "global" && worst.id === worstId &&
            worst.username === author.username &&
            worst.body === "global worst" &&
            worst.kind === "message" &&
            !("clubId" in worst),
            JSON.stringify(worst));
        check("D5 distinct-reporter count is 3",
            worst.reportCount === 3);
        check("D6 non-null reasons only, oldest first",
            JSON.stringify(worst.reasons) ===
                JSON.stringify(["first reason",
                    "second reason"]),
            JSON.stringify(worst.reasons));
        check("D7 hidden flag + hiddenAt set on hidden row",
            worst.hidden === true &&
            typeof worst.hiddenAt === "string" &&
            typeof worst.createdAt === "string");
        const newer = reports[1];
        check("D8 visible row: hidden false, hiddenAt null",
            newer.hidden === false && newer.hiddenAt === null &&
            newer.reportCount === 1 &&
            JSON.stringify(newer.reasons) ===
                JSON.stringify(["newer reason"]));
        check("D9 null-reason report yields empty reasons",
            reports[2].reportCount === 1 &&
            Array.isArray(reports[2].reasons) &&
            reports[2].reasons.length === 0);
        check("D10 no forbidden key in Global queue",
            !hasForbiddenKey(reports),
            JSON.stringify(reports).slice(0, 300));
        const text = JSON.stringify(reports);
        check("D11 no author/reporter id or email in payload",
            ![author.id, rep1.id, rep2.id, rep3.id,
                "@example.invalid"]
                .some((s) => text.includes(s)));
        const one =
            await chatService.listReportedMessages({ limit: 1 });
        check("D12 limit 1 returns only the worst row",
            one.reports.length === 1 &&
            one.reports[0].id === worstId && one.limit === 1);
    }

    check("D13 limit clamping mirrors neighbouring lists",
        normalizeReportReviewLimit(undefined) === 50 &&
        normalizeReportReviewLimit("garbage") === 50 &&
        normalizeReportReviewLimit(0) === 50 &&
        normalizeReportReviewLimit(-5) === 1 &&
        normalizeReportReviewLimit(2) === 2 &&
        normalizeReportReviewLimit(9999) ===
            CHAT_REPORT_REVIEW_MAX_LIMIT &&
        CHAT_REPORT_REVIEW_MAX_LIMIT === 100);

    check("D15 offset clamping (Step 207)",
        normalizeReportReviewOffset(undefined) === 0 &&
        normalizeReportReviewOffset("banana") === 0 &&
        normalizeReportReviewOffset(-5) === 0 &&
        normalizeReportReviewOffset("2") === 2 &&
        normalizeReportReviewOffset(999_999) ===
            CHAT_REPORT_REVIEW_MAX_OFFSET &&
        CHAT_REPORT_REVIEW_MAX_OFFSET === 10_000);
    check("D16 scope normalising: garbled reads all",
        normalizeReportReviewScope(undefined) === "all" &&
        normalizeReportReviewScope("banana") === "all" &&
        normalizeReportReviewScope("GLOBAL") === "global" &&
        normalizeReportReviewScope(" club ") === "club" &&
        normalizeReportReviewScope("all") === "all");
    check("D17 fetch probe is hard-bounded",
        normalizeReportReviewFetchLimit(3) === 3 &&
        normalizeReportReviewFetchLimit("banana") === 50 &&
        normalizeReportReviewFetchLimit(999_999) ===
            CHAT_REPORT_REVIEW_MAX_FETCH &&
        CHAT_REPORT_REVIEW_MAX_FETCH === 10_101);
    check("D19 clubId normalising (Step 209)",
        normalizeReportReviewClubId(undefined).clubId ===
            null &&
        normalizeReportReviewClubId(null).invalid ===
            false &&
        normalizeReportReviewClubId("").clubId === null &&
        normalizeReportReviewClubId("   ").invalid ===
            false &&
        normalizeReportReviewClubId(
            "AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE")
            .clubId ===
            "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee" &&
        normalizeReportReviewClubId("banana").invalid ===
            true &&
        normalizeReportReviewClubId("x".repeat(500))
            .invalid === true &&
        normalizeReportReviewClubId(["a", "b"]).invalid ===
            true &&
        normalizeReportReviewClubId({ id: "x" }).invalid ===
            true &&
        normalizeReportReviewClubId(7).invalid === true);
    {
        const fetched = await chatService
            .listReportedMessages({ fetchLimit: 2 });
        check("D18 service fetchLimit pages past page clamp",
            fetched.reports.length === 2 &&
            fetched.limit === 2 &&
            fetched.reports[0].id === worstId);
    }

    // A store without the review read answers empty.
    {
        const bare = new ChatService({ store: {} });
        const empty = await bare.listReportedMessages({});
        check("D14 store without review read: empty, no throw",
            empty.reports.length === 0 && empty.limit === 50);
    }

    // ========================================================
    section("club half: ephemeral reports across clubs");
    // ========================================================

    const accounts = new Map([
        ["owner", "Owner"], ["cauthor", "ClubAuthor"],
        ["m2", "MemberTwo"], ["m3", "MemberThree"],
        ["m4", "MemberFour"], ["m5", "MemberFive"],
        ["rival", "Rival"]
    ].map(([id, username]) => [id, {
        username,
        created_at: new Date("2026-01-01"),
        matches_played: 99
    }]));
    const clubs = new ClubService({
        getAccount: async (userId) =>
            accounts.get(userId) || null
    });

    {
        const empty = await clubs.listReportedChatMessages({});
        check("C1 no club chat yet: empty queue",
            empty.reports.length === 0 && empty.limit === 50);
    }

    const made = clubs.createClub(
        { ownerId: "owner", name: "Breakers" });
    const clubId = made.club.id;
    for (const id of ["cauthor", "m2", "m3", "m4"]) {
        clubs.joinClub(clubId, id);
    }
    const rivalClub = clubs.createClub(
        { ownerId: "rival", name: "Sharks" });

    const t0 = Date.parse("2026-12-20T00:00:00Z");
    const clubPosted = await clubs.postChat(
        clubId, "cauthor", "club worst", t0);
    await clubs.postChat(clubId, "owner", "club quiet", t0);
    const clubMsgId = clubPosted.message.id;
    await clubs.reportChatMessage(
        clubId, "owner", clubMsgId, "club reason one");
    await clubs.reportChatMessage(clubId, "m2", clubMsgId);
    const hiddenReport = await clubs.reportChatMessage(
        clubId, "m3", clubMsgId, "club reason two");
    check("C2 third club report auto-hides (Step 187 rule)",
        hiddenReport.ok === true &&
        hiddenReport.reportCount === 3 &&
        hiddenReport.hidden === true,
        JSON.stringify(hiddenReport));

    const rivalPosted = await clubs.postChat(
        rivalClub.club.id, "rival", "rival line", t0);
    // rival is author; nobody else is in Sharks, so report
    // via a joined member to get a second club in queue.
    clubs.joinClub(rivalClub.club.id, "m5");
    await clubs.reportChatMessage(
        rivalClub.club.id, "m5", rivalPosted.message.id,
        "rival reason");

    {
        const { reports } =
            await clubs.listReportedChatMessages({});
        check("C3 both clubs' reported rows listed, quiet absent",
            reports.length === 2 &&
            !reports.some((r) => r.body === "club quiet"),
            JSON.stringify(reports.map((r) => r.body)));
        const worst = reports[0];
        check("C4 club worst first: scope/clubId/count/hidden",
            worst.scope === "club" && worst.clubId === clubId &&
            worst.id === clubMsgId &&
            worst.username === "ClubAuthor" &&
            worst.reportCount === 3 && worst.hidden === true &&
            typeof worst.hiddenAt === "string",
            JSON.stringify(worst));
        check("C5 club reasons: non-null only, in report order",
            JSON.stringify(worst.reasons) ===
                JSON.stringify(["club reason one",
                    "club reason two"]),
            JSON.stringify(worst.reasons));
        const rival = reports[1];
        check("C6 second club row carries its own clubId",
            rival.scope === "club" &&
            rival.clubId === rivalClub.club.id &&
            rival.reportCount === 1 && rival.hidden === false &&
            rival.hiddenAt === null);
        check("C7 no forbidden key in club queue",
            !hasForbiddenKey(reports),
            JSON.stringify(reports).slice(0, 300));
        const text = JSON.stringify(reports);
        check("C8 no reporter/author account id in club payload",
            !["\"cauthor\"", "\"owner\"", "\"m2\"", "\"m3\"",
                "\"m4\"", "\"m5\"", "\"rival\""]
                .some((s) => text.includes(s)),
            text.slice(0, 300));
        const one =
            await clubs.listReportedChatMessages({ limit: 1 });
        check("C9 club limit 1 returns only the worst row",
            one.reports.length === 1 &&
            one.reports[0].id === clubMsgId);
    }

    {
        const fetched = await clubs
            .listReportedChatMessages({ fetchLimit: 1 });
        check("C10 club fetchLimit bounds the club half",
            fetched.reports.length === 1 &&
            fetched.limit === 1 &&
            fetched.reports[0].id === clubMsgId);
    }

    // Step 209: per-club filter at the service seam.
    {
        const only = await clubs.listReportedChatMessages(
            { clubId });
        check("C11 clubId filter: that club only",
            only.reports.length === 1 &&
            only.reports[0].clubId === clubId &&
            only.reports[0].id === clubMsgId,
            JSON.stringify(only.reports.map(
                (r) => r.body)));
        const rivalOnly = await clubs
            .listReportedChatMessages(
                { clubId: rivalClub.club.id, fetchLimit: 1 });
        check("C12 filter runs before the bounded slice",
            rivalOnly.reports.length === 1 &&
            rivalOnly.reports[0].body === "rival line",
            JSON.stringify(rivalOnly.reports.map(
                (r) => r.body)));
        const upper = await clubs.listReportedChatMessages(
            { clubId: clubId.toUpperCase() });
        check("C13 upper-case clubId still matches",
            upper.reports.length === 1 &&
            upper.reports[0].clubId === clubId);
        const unknown = await clubs
            .listReportedChatMessages({
                clubId:
                    "00000000-0000-4000-8000-0000000000ff"
            });
        check("C14 unknown club: empty, no throw",
            unknown.reports.length === 0);
    }

    // Step 211: picker list at the service seam. A third
    // club with chat but no reports must be absent.
    accounts.set("qowner", {
        username: "QuietOwner",
        created_at: new Date("2026-01-01"),
        matches_played: 99
    });
    const quietClub = clubs.createClub(
        { ownerId: "qowner", name: "QuietClub" });
    await clubs.postChat(
        quietClub.club.id, "qowner", "nobody reported this",
        t0);
    {
        const { clubs: picker } =
            await clubs.listReportedChatClubs();
        check("C15 picker: only clubs with reports, ordered",
            picker.length === 2 &&
            picker[0].clubId === clubId &&
            picker[1].clubId === rivalClub.club.id &&
            !picker.some((c) =>
                c.clubId === quietClub.club.id),
            JSON.stringify(picker));
        check("C16 picker: labels + counts exact",
            picker[0].label === "Breakers" &&
            picker[0].reportCount === 3 &&
            picker[0].reportedMessageCount === 1 &&
            picker[1].label === "Sharks" &&
            picker[1].reportCount === 1 &&
            picker[1].reportedMessageCount === 1,
            JSON.stringify(picker));
        check("C17 picker rows are exactly the allowlist",
            picker.every((c) => JSON.stringify(
                Object.keys(c).sort()) ===
                JSON.stringify(["clubId", "label",
                    "reportCount",
                    "reportedMessageCount"])) &&
            !hasForbiddenKey(picker) &&
            !JSON.stringify(picker).includes("club worst"));
    }
    {
        // DB-backed name lookup: club absent from the
        // in-memory map (restart shape) reads its name
        // from the clubs table, id+name only.
        const dbClubs = new ClubService({
            getAccount: async (userId) =>
                accounts.get(userId) || null
        });
        const madeDb = dbClubs.createClub(
            { ownerId: "owner", name: "MemoryName" });
        dbClubs.joinClub(madeDb.club.id, "cauthor");
        dbClubs.joinClub(madeDb.club.id, "m2");
        const postedDb = await dbClubs.postChat(
            madeDb.club.id, "cauthor", "db club line", t0);
        await dbClubs.reportChatMessage(
            madeDb.club.id, "m2", postedDb.message.id);
        dbClubs.clubs.delete(madeDb.club.id);
        let seenSql = "";
        dbClubs.db = {
            async query(sql, params) {
                seenSql = sql;
                return { rows: params[0].includes(
                    madeDb.club.id)
                    ? [{ id: madeDb.club.id,
                        name: "DbName" }] : [] };
            }
        };
        const { clubs: picker } =
            await dbClubs.listReportedChatClubs();
        check("C18 picker label from clubs table when needed",
            picker.length === 1 &&
            picker[0].label === "DbName" &&
            /SELECT id, name FROM clubs/.test(seenSql),
            JSON.stringify(picker) + " " + seenSql);
        dbClubs.db = {
            async query() { return { rows: [] }; }
        };
        const { clubs: unnamed } =
            await dbClubs.listReportedChatClubs();
        check("C19 unknown club name: short-id label",
            unnamed.length === 1 &&
            unnamed[0].label ===
                `Club ${madeDb.club.id.slice(0, 8)}`,
            JSON.stringify(unnamed));
        const bare = new ClubService({
            getAccount: async () => null
        });
        const { clubs: none } =
            await bare.listReportedChatClubs();
        check("C20 no club chat: empty picker, no throw",
            none.length === 0);
    }

    // ========================================================
    section("route: GET /api/chat/admin/reports");
    // ========================================================

    {
        const express = (await import("express")).default;
        const jwt = (await import("jsonwebtoken")).default;
        const ADMIN_ID =
            "00000000-0000-4000-8000-0000000000b1";
        const REGULAR_ID =
            "00000000-0000-4000-8000-0000000000b2";
        const fakeAdminDb = {
            async query(sql, params) {
                return {
                    rows: params && params[0] === ADMIN_ID
                        ? [{ "1": 1 }] : []
                };
            }
        };
        const app = express();
        app.use(express.json());
        app.use("/api/chat", createChatRouter({
            chatService, clubService: clubs, db: fakeAdminDb
        }));
        // Second mount without clubService: Global half only.
        app.use("/api/chat-global-only", createChatRouter({
            chatService, db: fakeAdminDb
        }));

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
            const call = async (path, id) => {
                const res = await fetch(`${base}${path}`, {
                    headers: id
                        ? { Authorization:
                            `Bearer ${tokenFor(id)}` }
                        : {}
                });
                return { status: res.status,
                    body: await res.json() };
            };

            const anon = await call("/api/chat/admin/reports");
            check("R1 unauthenticated is 401 (admin-mute shape)",
                anon.status === 401,
                JSON.stringify(anon.body));

            const denied = await call(
                "/api/chat/admin/reports", REGULAR_ID);
            check("R2 non-admin is 403 NOT_PLATFORM_ADMIN",
                denied.status === 403 &&
                denied.body.error === "NOT_PLATFORM_ADMIN",
                JSON.stringify(denied.body));

            const ok = await call(
                "/api/chat/admin/reports", ADMIN_ID);
            check("R3 admin gets merged Global+club queue",
                ok.status === 200 && ok.body.success === true &&
                ok.body.limit === 50 &&
                ok.body.reports.length === 5,
                JSON.stringify(ok.body).slice(0, 300));
            const bodies = ok.body.reports.map((r) => r.body);
            check("R4 merged ordering: 3-report rows first",
                ok.body.reports[0].reportCount === 3 &&
                ok.body.reports[1].reportCount === 3 &&
                bodies.includes("global worst") &&
                bodies.includes("club worst") &&
                !bodies.includes("global quiet") &&
                !bodies.includes("club quiet"),
                bodies.join("|"));
            check("R5 scopes present; clubId only on club rows",
                ok.body.reports.every((r) =>
                    (r.scope === "club") === ("clubId" in r)) &&
                ok.body.reports.some((r) =>
                    r.scope === "global") &&
                ok.body.reports.some((r) =>
                    r.scope === "club"));
            check("R6 no forbidden key / id in route payload",
                !hasForbiddenKey(ok.body) &&
                ![author.id, rep1.id, rep2.id, rep3.id]
                    .some((s) =>
                        JSON.stringify(ok.body).includes(s)));

            const limited = await call(
                "/api/chat/admin/reports?limit=2", ADMIN_ID);
            check("R7 limit=2 returns top 2, echoes limit",
                limited.status === 200 &&
                limited.body.reports.length === 2 &&
                limited.body.limit === 2 &&
                limited.body.reports.every(
                    (r) => r.reportCount === 3));

            const huge = await call(
                "/api/chat/admin/reports?limit=9999", ADMIN_ID);
            check("R8 limit clamps to max 100",
                huge.status === 200 && huge.body.limit === 100 &&
                huge.body.reports.length === 5);

            const garbled = await call(
                "/api/chat/admin/reports?limit=banana",
                ADMIN_ID);
            check("R9 garbled limit reads as default 50",
                garbled.status === 200 &&
                garbled.body.limit === 50 &&
                garbled.body.reports.length === 5);

            const globalOnly = await call(
                "/api/chat-global-only/admin/reports",
                ADMIN_ID);
            check("R10 no clubService wired: Global half only",
                globalOnly.status === 200 &&
                globalOnly.body.reports.length === 3 &&
                globalOnly.body.reports.every(
                    (r) => r.scope === "global"),
                JSON.stringify(globalOnly.body).slice(0, 200));

            // ---- Step 207: pagination + scope filter ----
            const keyOf = (r) =>
                `${r.scope}:${r.clubId ?? ""}:${r.id}`;
            const fullKeys = ok.body.reports.map(keyOf);
            check("P1 default page carries paging metadata",
                ok.body.offset === 0 && ok.body.scope === "all" &&
                ok.body.hasMore === false);
            const page1 = await call(
                "/api/chat/admin/reports?limit=2&offset=0",
                ADMIN_ID);
            const page2 = await call(
                "/api/chat/admin/reports?limit=2&offset=2",
                ADMIN_ID);
            const page3 = await call(
                "/api/chat/admin/reports?limit=2&offset=4",
                ADMIN_ID);
            check("P2 page sizes + hasMore probe",
                page1.body.reports.length === 2 &&
                page1.body.hasMore === true &&
                page1.body.offset === 0 &&
                page2.body.reports.length === 2 &&
                page2.body.hasMore === true &&
                page2.body.offset === 2 &&
                page3.body.reports.length === 1 &&
                page3.body.hasMore === false &&
                page3.body.offset === 4,
                JSON.stringify([page1.body, page2.body,
                    page3.body]).slice(0, 300));
            const pagedKeys = [page1, page2, page3]
                .flatMap((p) => p.body.reports.map(keyOf));
            check("P3 pages concatenate to full set, no overlap",
                JSON.stringify(pagedKeys) ===
                    JSON.stringify(fullKeys) &&
                new Set(pagedKeys).size === pagedKeys.length,
                pagedKeys.join("|"));
            check("P4 paged payload still allowlisted",
                ![page1, page2, page3].some((p) =>
                    hasForbiddenKey(p.body) ||
                    [author.id, rep1.id].some((s) =>
                        JSON.stringify(p.body).includes(s))));
            const probe = await call(
                "/api/chat/admin/reports?limit=1", ADMIN_ID);
            check("P5 limit=1 probe still works, hasMore true",
                probe.status === 200 &&
                probe.body.reports.length === 1 &&
                probe.body.hasMore === true &&
                probe.body.limit === 1);
            const beyond = await call(
                "/api/chat/admin/reports?limit=2&offset=99",
                ADMIN_ID);
            check("P6 offset beyond end: empty, hasMore false",
                beyond.status === 200 &&
                beyond.body.reports.length === 0 &&
                beyond.body.hasMore === false &&
                beyond.body.offset === 99);
            const globalScope = await call(
                "/api/chat/admin/reports?scope=global",
                ADMIN_ID);
            const globalPage2 = await call(
                "/api/chat/admin/reports" +
                "?scope=global&limit=2&offset=2", ADMIN_ID);
            check("P7 scope=global filters + pages Global only",
                globalScope.body.scope === "global" &&
                globalScope.body.reports.length === 3 &&
                globalScope.body.reports.every(
                    (r) => r.scope === "global") &&
                globalScope.body.hasMore === false &&
                globalPage2.body.reports.length === 1 &&
                globalPage2.body.hasMore === false &&
                globalPage2.body.reports[0].body ===
                    globalScope.body.reports[2].body);
            const clubScope = await call(
                "/api/chat/admin/reports?scope=club", ADMIN_ID);
            const clubPage2 = await call(
                "/api/chat/admin/reports" +
                "?scope=club&limit=1&offset=1", ADMIN_ID);
            check("P8 scope=club filters + pages club only",
                clubScope.body.scope === "club" &&
                clubScope.body.reports.length === 2 &&
                clubScope.body.reports.every(
                    (r) => r.scope === "club" &&
                        "clubId" in r) &&
                clubPage2.body.reports.length === 1 &&
                clubPage2.body.hasMore === false &&
                clubPage2.body.reports[0].body ===
                    clubScope.body.reports[1].body);
            const badScope = await call(
                "/api/chat/admin/reports?scope=banana",
                ADMIN_ID);
            const upperScope = await call(
                "/api/chat/admin/reports?scope=GLOBAL",
                ADMIN_ID);
            check("P9 garbled scope reads all; case normalised",
                badScope.status === 200 &&
                badScope.body.scope === "all" &&
                badScope.body.reports.length === 5 &&
                upperScope.body.scope === "global" &&
                upperScope.body.reports.length === 3);
            const badOffset = await call(
                "/api/chat/admin/reports?offset=banana",
                ADMIN_ID);
            const negOffset = await call(
                "/api/chat/admin/reports?offset=-5", ADMIN_ID);
            const hugeOffset = await call(
                "/api/chat/admin/reports?offset=999999",
                ADMIN_ID);
            check("P10 garbled/negative offset 0; huge clamps",
                badOffset.body.offset === 0 &&
                badOffset.body.reports.length === 5 &&
                negOffset.body.offset === 0 &&
                hugeOffset.body.offset ===
                    CHAT_REPORT_REVIEW_MAX_OFFSET &&
                hugeOffset.body.reports.length === 0 &&
                hugeOffset.body.hasMore === false);
            const deniedPaged = await call(
                "/api/chat/admin/reports" +
                "?limit=2&offset=2&scope=club", REGULAR_ID);
            const anonPaged = await call(
                "/api/chat/admin/reports?scope=club");
            check("P11 paging params do not weaken the guard",
                deniedPaged.status === 403 &&
                deniedPaged.body.error ===
                    "NOT_PLATFORM_ADMIN" &&
                anonPaged.status === 401);

            // ---- Step 209: per-club filter ----
            // Two more reported lines in the main club, so
            // it holds 3 reported rows and paging under
            // the filter has a real second page. Merged
            // queue is now 3 Global + 3 main-club + 1
            // rival = 7.
            const extra1 = await clubs.postChat(
                clubId, "cauthor", "club extra one",
                t0 + 10_000);
            await clubs.reportChatMessage(
                clubId, "owner", extra1.message.id,
                "extra reason");
            const extra2 = await clubs.postChat(
                clubId, "cauthor", "club extra two",
                t0 + 20_000);
            await clubs.reportChatMessage(
                clubId, "m2", extra2.message.id);
            const clubPath = "/api/chat/admin/reports" +
                `?clubId=${encodeURIComponent(clubId)}`;
            const onlyClub = await call(clubPath, ADMIN_ID);
            check("Q1 clubId filters to that club only",
                onlyClub.status === 200 &&
                onlyClub.body.scope === "club" &&
                onlyClub.body.clubId === clubId &&
                onlyClub.body.reports.length === 3 &&
                onlyClub.body.reports.every((r) =>
                    r.scope === "club" &&
                    r.clubId === clubId) &&
                onlyClub.body.hasMore === false,
                JSON.stringify(onlyClub.body)
                    .slice(0, 300));
            const clubVsScope = await call(
                clubPath + "&scope=global", ADMIN_ID);
            check("Q2 clubId wins over scope=global",
                clubVsScope.body.scope === "club" &&
                clubVsScope.body.clubId === clubId &&
                clubVsScope.body.reports.length === 3 &&
                clubVsScope.body.reports.every((r) =>
                    r.scope === "club"));
            const filteredPage1 = await call(
                clubPath + "&limit=2&offset=0", ADMIN_ID);
            const filteredPage2 = await call(
                clubPath + "&limit=2&offset=2", ADMIN_ID);
            const clubKeys = onlyClub.body.reports.map(keyOf);
            const clubPagedKeys = [filteredPage1, filteredPage2]
                .flatMap((pg) => pg.body.reports.map(keyOf));
            check("Q3 paging + hasMore exact under filter",
                filteredPage1.body.reports.length === 2 &&
                filteredPage1.body.hasMore === true &&
                filteredPage2.body.reports.length === 1 &&
                filteredPage2.body.hasMore === false &&
                JSON.stringify(clubPagedKeys) ===
                    JSON.stringify(clubKeys),
                clubPagedKeys.join("|"));
            const unknownClub = await call(
                "/api/chat/admin/reports?clubId=" +
                "00000000-0000-4000-8000-0000000000ff",
                ADMIN_ID);
            check("Q4 unknown club: empty, hasMore false",
                unknownClub.status === 200 &&
                unknownClub.body.reports.length === 0 &&
                unknownClub.body.hasMore === false &&
                unknownClub.body.scope === "club" &&
                unknownClub.body.clubId ===
                    "00000000-0000-4000-8000-0000000000ff");
            const garbledClub = await call(
                "/api/chat/admin/reports?clubId=banana",
                ADMIN_ID);
            const oversizedClub = await call(
                "/api/chat/admin/reports?clubId=" +
                "x".repeat(500), ADMIN_ID);
            const repeatedClub = await call(
                "/api/chat/admin/reports?clubId=" +
                `${clubId}&clubId=${rivalClub.club.id}`,
                ADMIN_ID);
            check("Q5 garbled clubId: empty, never widened",
                [garbledClub, oversizedClub, repeatedClub]
                    .every((r) => r.status === 200 &&
                        r.body.reports.length === 0 &&
                        r.body.hasMore === false &&
                        r.body.scope === "club" &&
                        r.body.clubId === null),
                JSON.stringify([garbledClub.status,
                    oversizedClub.status,
                    repeatedClub.status]));
            const emptyClub = await call(
                "/api/chat/admin/reports?clubId=", ADMIN_ID);
            check("Q6 empty clubId: exact Step 207 response",
                emptyClub.status === 200 &&
                emptyClub.body.scope === "all" &&
                emptyClub.body.reports.length === 7 &&
                !("clubId" in emptyClub.body) &&
                !("clubId" in ok.body));
            const upperClub = await call(
                "/api/chat/admin/reports?clubId=" +
                clubId.toUpperCase(), ADMIN_ID);
            check("Q7 upper-case clubId matches, echoes lower",
                upperClub.body.reports.length === 3 &&
                upperClub.body.clubId === clubId);
            const deniedClub = await call(
                clubPath, REGULAR_ID);
            const anonClub = await call(clubPath);
            check("Q8 clubId does not weaken the guard",
                deniedClub.status === 403 &&
                deniedClub.body.error ===
                    "NOT_PLATFORM_ADMIN" &&
                anonClub.status === 401);
            check("Q9 filtered payload still allowlisted",
                !hasForbiddenKey(onlyClub.body) &&
                ![author.id, rep1.id, rep2.id, rep3.id]
                    .some((s) => JSON.stringify(
                        onlyClub.body).includes(s)));

            // ---- Step 211: club picker list ----
            // Main club now: 3 reported messages, 5 reports
            // (3 + 1 + 1). Rival: 1 message, 1 report.
            // QuietClub has chat, no reports: absent.
            check("K1 no includeClubs: no clubs key (compat)",
                !("clubs" in ok.body) &&
                !("clubs" in onlyClub.body));
            const picker = await call(
                "/api/chat/admin/reports?includeClubs=1",
                ADMIN_ID);
            check("K2 includeClubs=1 lists clubs with reports",
                picker.status === 200 &&
                Array.isArray(picker.body.clubs) &&
                picker.body.clubs.length === 2 &&
                picker.body.clubs[0].clubId === clubId &&
                picker.body.clubs[1].clubId ===
                    rivalClub.club.id &&
                !picker.body.clubs.some((c) =>
                    c.clubId === quietClub.club.id),
                JSON.stringify(picker.body.clubs));
            check("K3 picker labels + counts exact",
                picker.body.clubs[0].label === "Breakers" &&
                picker.body.clubs[0].reportCount === 5 &&
                picker.body.clubs[0]
                    .reportedMessageCount === 3 &&
                picker.body.clubs[1].label === "Sharks" &&
                picker.body.clubs[1].reportCount === 1 &&
                picker.body.clubs[1]
                    .reportedMessageCount === 1,
                JSON.stringify(picker.body.clubs));
            check("K4 picker rows exactly the allowlist",
                picker.body.clubs.every((c) =>
                    JSON.stringify(Object.keys(c).sort()) ===
                    JSON.stringify(["clubId", "label",
                        "reportCount",
                        "reportedMessageCount"])) &&
                !hasForbiddenKey(picker.body.clubs) &&
                ![author.id, rep1.id, "club worst",
                    "rival line"].some((s) =>
                    JSON.stringify(picker.body.clubs)
                        .includes(s)));
            check("K5 queue unchanged alongside picker list",
                picker.body.reports.length === 7 &&
                picker.body.scope === "all" &&
                picker.body.hasMore === false);
            const pickerFiltered = await call(
                clubPath + "&includeClubs=1", ADMIN_ID);
            check("K6 picker list rides a filtered read too",
                pickerFiltered.body.clubId === clubId &&
                pickerFiltered.body.reports.length === 3 &&
                pickerFiltered.body.clubs.length === 2);
            const pickerGarbled = await call(
                "/api/chat/admin/reports" +
                "?includeClubs=banana", ADMIN_ID);
            check("K7 garbled includeClubs: no clubs key",
                pickerGarbled.status === 200 &&
                !("clubs" in pickerGarbled.body));
            const pickerGlobalOnly = await call(
                "/api/chat-global-only/admin/reports" +
                "?includeClubs=1", ADMIN_ID);
            check("K8 no clubService: empty picker list",
                pickerGlobalOnly.status === 200 &&
                Array.isArray(pickerGlobalOnly.body.clubs) &&
                pickerGlobalOnly.body.clubs.length === 0);
            const deniedPicker = await call(
                "/api/chat/admin/reports?includeClubs=1",
                REGULAR_ID);
            const anonPicker = await call(
                "/api/chat/admin/reports?includeClubs=1");
            check("K9 includeClubs does not weaken the guard",
                deniedPicker.status === 403 &&
                deniedPicker.body.error ===
                    "NOT_PLATFORM_ADMIN" &&
                anonPicker.status === 401 &&
                !("clubs" in deniedPicker.body) &&
                !("clubs" in anonPicker.body));
        } finally {
            await new Promise((resolve) =>
                server.close(resolve));
        }
    }

    // ========================================================
    section("source: wiring, read-only, no migration");
    // ========================================================

    {
        const routesJs = read("server/routes/chat.routes.js");
        const serverJs = read("server/server.js");
        check("S1 route declared behind requirePlatformAdmin",
            routesJs.includes('"/admin/reports"') &&
            routesJs.indexOf('"/admin/reports"') <
                routesJs.lastIndexOf("requirePlatformAdmin({") &&
            routesJs.includes("listReportedMessages") &&
            routesJs.includes("listReportedChatMessages"));
        check("S2 server.js wires clubService into chat router",
            /createChatRouter\(\{\s*chatService,[\s\S]{0,400}clubService\s*\}\)/
                .test(serverJs));
        check("S3 no unhide/delete/dismiss action invented",
            !/admin\/reports\/[^\s"']*(unhide|delete|dismiss)/
                .test(routesJs) &&
            !routesJs.includes('"/admin/unhide"'));
        check("S4 no new migration for the review queue",
            !fs.readdirSync(path.join(REPO_ROOT,
                "database/migrations"))
                .some((name) => /report.*review|review.*report/
                    .test(name)));
        const chatSvc = read("server/services/ChatService.js");
        check("S7 picker list is opt-in + guarded route",
            routesJs.includes("includeClubs") &&
            routesJs.includes("listReportedChatClubs"));
        check("S6 route parses clubId via the normaliser",
            routesJs.includes(
                "normalizeReportReviewClubId") &&
            routesJs.includes("clubId: clubFilter.clubId"));
        check("S5 Global query never selects reporter/author id",
            chatSvc.includes("COUNT(DISTINCT cr.reporter_id)") &&
            !/listReportedMessages[\s\S]{0,1200}cm\.user_id/
                .test(chatSvc));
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
        `\nCHAT REPORT REVIEW: ${passed} passed, ` +
        `${failed} failed (SECTION CRASHED)\n`);
    process.exitCode = 1;
} else {
    console.log(
        `\nCHAT REPORT REVIEW: ${passed} passed, ${failed} failed\n`);
    process.exitCode = failed === 0 ? 0 : 1;
}
