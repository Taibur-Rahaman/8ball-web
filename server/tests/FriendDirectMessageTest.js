// ============================================================
// FRIEND DIRECT MESSAGES (2026-12-17, migration 078)
// ============================================================
//
// Private 1:1 DMs between accepted friends - the backend the
// chat drawer's Friends tab was missing.
//
//   * A  memory service: friend sends/reads, non-friend and
//        pending refused, block either direction refused
//        (direction never revealed), admin mute honoured,
//        content rules shared with Global Chat, unread/read
//        state, report (recipient only, once, no auto-hide),
//        unfriend closes the thread, public shape carries
//        usernames only - no user id, no wallet figure
//   * R  the /api/dm routes: 401 without a token, 403
//        non-friend, 404 unknown name / non-participant
//        report, live dm:message announced to the
//        recipient's user room only
//   * D  real Postgres (scratch, disposable): migration 078
//        applied, the same flows through
//        PostgresDirectMessageStore, conservation - no
//        wallet_transactions / escrows / wallets rows are
//        created by any DM operation
//   * S  source: server.js mounts /api/dm and binds the
//        notifier, the drawer has no not-available note and
//        no innerHTML, migration 078 names no money table
//
// The DB section skips cleanly without a disposable database
// (exit 2 before anything runs, the ChatModeration shape).
//
// Run: node server/tests/FriendDirectMessageTest.js

// Dummy token secrets for the route section (the authenticate
// middleware reads them at import). Dummies for this suite,
// never real secrets; process env only, no file written.
process.env.ACCESS_TOKEN_SECRET ||= "test-dummy-secret-123";
process.env.REFRESH_TOKEN_SECRET ||= "test-dummy-refresh-123";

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

// DirectMessageService / directMessageNotifier are imported
// DYNAMICALLY inside the try, after redirectProcessToScratch
// (ChatModeration shape, fixed 17 Dec 2026 run 51): the service
// reaches config/database.js statically through ChatService, so
// a static import here bound the application pool to the
// inherited DB_* before the redirect and tripped
// ApplicationPoolSeveranceTest R1, ScratchIdentityGateTest G4
// and TestDatabaseBoundaryTest D3/D4.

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

console.log("\nFRIEND DIRECT MESSAGES\n");

const FORBIDDEN_KEYS =
    ["userId", "user_id", "senderId", "sender_id",
        "recipientId", "recipient_id", "reporterId",
        "balance", "wallet", "escrow", "secret", "token",
        "password"];
const hasForbiddenKey = (value) => {
    const text = JSON.stringify(value);
    return FORBIDDEN_KEYS.some((k) => text.includes(`"${k}"`));
};

// ============================================================
// DATABASE - scratch only (ChatModeration shape: create, then
// try { migrate; redirect; all work } finally { end pools;
// cleanup }, so the scratch database reaches its cleanup on
// every path)
// ============================================================

let pool = null;
let appPool = null;
let dbError = null;

{
    const permission = await checkCreateDatabasePermission();
    if (!permission.ok) {
        console.log(`\n  DB section SKIPPED - ${permission.reason}\n`);
        console.log(
            "  NOTE: no disposable database was available, so " +
            "nothing in this suite ran - the DM claims are NOT " +
            "verified by this run.\n");
        process.exit(2);
    }
}

const scratch = scratchDatabaseName();
assertNotProduction(scratch);
console.log(`  scratch database : ${scratch}`);
console.log("  production       : REFUSED");

await createScratchDatabase(scratch);

try {

    await migrateScratchDatabase(scratch);
    redirectProcessToScratch(scratch);
    pool = await scratchPool(scratch);

    // ---- IMPORTED AFTER THE REDIRECT, INSIDE THE TRY ----
    const {
        default: DirectMessageService,
        MemoryDirectMessageStore,
        PostgresDirectMessageStore
    } = await import("../services/DirectMessageService.js");
    const {
        bind: bindDmNotifier,
        reset: resetDmNotifier
    } = await import("../net/directMessageNotifier.js");

    // Inner try/catch records a section crash in dbError; the
    // OUTER try keeps the ChatModeration try/finally shape (no
    // catch between try and finally) that ScratchIdentityGate
    // G4 recognises as holding the redirect.
    try {

    // ========================================================
    section("A. memory service: friends only, block, mute");

    const store = new MemoryDirectMessageStore();
    const ALICE = "00000000-0000-4000-8000-0000000000d1";
    const BOB = "00000000-0000-4000-8000-0000000000d2";
    const CAROL = "00000000-0000-4000-8000-0000000000d3";
    const DAVE = "00000000-0000-4000-8000-0000000000d4";
    store.addUser(ALICE, "Alice");
    store.addUser(BOB, "Bob");
    store.addUser(CAROL, "Carol");
    store.addUser(DAVE, "Dave");
    store.addFriendship(ALICE, BOB);
    store.addFriendship(ALICE, DAVE);
    const svc = new DirectMessageService({ store });

    const sent = await svc.sendMessage(
        { userId: ALICE, username: "bob", text: "hello bob" });
    check("A1 an accepted friend can DM (name case-insensitive)",
        sent.ok === true && sent.message.body === "hello bob" &&
        sent.message.from === "Alice" && sent.message.mine === true,
        JSON.stringify(sent));
    check("A2 the public message carries no user id / wallet key",
        !hasForbiddenKey(sent.message));

    const stranger = await svc.sendMessage(
        { userId: CAROL, username: "Alice", text: "hi stranger" });
    check("A3 a non-friend cannot DM",
        stranger.ok === false && stranger.error === "NOT_FRIENDS");
    const strangerRead = await svc.listThread(
        { userId: CAROL, username: "Alice" });
    check("A4 a non-friend cannot read the thread",
        strangerRead.ok === false &&
        strangerRead.error === "NOT_FRIENDS");
    const unknown = await svc.sendMessage(
        { userId: ALICE, username: "Nobody", text: "hi" });
    check("A5 an unknown name is PLAYER_NOT_FOUND",
        unknown.ok === false && unknown.error === "PLAYER_NOT_FOUND");
    const self = await svc.sendMessage(
        { userId: ALICE, username: "Alice", text: "hi me" });
    check("A6 messaging yourself is refused",
        self.ok === false && self.error === "CANNOT_MESSAGE_SELF");
    const link = await svc.sendMessage(
        { userId: ALICE, username: "Bob", text: "see www.example.com" });
    check("A7 Global Chat content rules apply (no links)",
        link.ok === false && link.error === "LINKS_NOT_ALLOWED");
    const long = await svc.sendMessage(
        { userId: ALICE, username: "Bob", text: "x".repeat(201) });
    check("A8 the 200-char limit applies",
        long.ok === false && long.error === "MESSAGE_TOO_LONG");

    const bobList = await svc.listConversations(BOB);
    check("A9 recipient conversation list shows unread 1",
        bobList.conversations.length === 1 &&
        bobList.conversations[0].username === "Alice" &&
        bobList.conversations[0].unreadCount === 1 &&
        bobList.unreadCount === 1 &&
        !hasForbiddenKey(bobList.conversations));
    const thread = await svc.listThread(
        { userId: BOB, username: "Alice" });
    check("A10 thread read does not itself mark read",
        thread.ok === true && thread.messages.length === 1 &&
        thread.messages[0].mine === false &&
        (await svc.listConversations(BOB)).unreadCount === 1);
    const marked = await svc.markRead(
        { userId: BOB, username: "Alice" });
    check("A11 markRead clears the unread count",
        marked.ok === true && marked.marked === 1 &&
        (await svc.listConversations(BOB)).unreadCount === 0);
    const markedAgain = await svc.markRead(
        { userId: BOB, username: "Alice" });
    check("A12 markRead again is a no-op success",
        markedAgain.ok === true && markedAgain.marked === 0);

    // Block either direction.
    store.block(BOB, ALICE);
    const blockedSend = await svc.sendMessage(
        { userId: ALICE, username: "Bob", text: "still there?" });
    check("A13 blocked by the recipient: send refused, " +
        "direction not revealed",
        blockedSend.ok === false &&
        blockedSend.error === "CANNOT_MESSAGE");
    const blockerSend = await svc.sendMessage(
        { userId: BOB, username: "Alice", text: "and back" });
    check("A14 the blocker cannot DM either (either direction)",
        blockerSend.ok === false &&
        blockerSend.error === "CANNOT_MESSAGE");
    const blockedRead = await svc.listThread(
        { userId: ALICE, username: "Bob" });
    check("A15 existing thread stays readable while blocked",
        blockedRead.ok === true && blockedRead.messages.length === 1);
    store.blocks.clear();

    // Admin mute (chat_mutes shape).
    store.setMute(ALICE, new Date(Date.now() + 60_000).toISOString());
    const muted = await svc.sendMessage(
        { userId: ALICE, username: "Bob", text: "muted hello" });
    check("A16 a muted player cannot DM (MUTED + retryAfterMs)",
        muted.ok === false && muted.error === "MUTED" &&
        muted.retryAfterMs > 0);
    store.setMute(ALICE, new Date(Date.now() - 1000).toISOString());
    const unmuted = await svc.sendMessage(
        { userId: ALICE, username: "Bob", text: "free again" });
    check("A17 an expired mute no longer blocks DMs",
        unmuted.ok === true);

    // Report: recipient only, once, message stays.
    const msgId = unmuted.message.id;
    const ownReport = await svc.reportMessage(
        { reporterId: ALICE, messageId: msgId });
    check("A18 reporting your own DM is refused",
        ownReport.ok === false &&
        ownReport.error === "CANNOT_REPORT_OWN");
    const outsiderReport = await svc.reportMessage(
        { reporterId: CAROL, messageId: msgId });
    check("A19 a non-participant report is MESSAGE_NOT_FOUND",
        outsiderReport.ok === false &&
        outsiderReport.error === "MESSAGE_NOT_FOUND");
    const report = await svc.reportMessage(
        { reporterId: BOB, messageId: msgId, reason: "rude" });
    check("A20 the recipient can report a DM",
        report.ok === true && report.reportCount === 1);
    const dupReport = await svc.reportMessage(
        { reporterId: BOB, messageId: msgId });
    check("A21 a repeat report is ALREADY_REPORTED",
        dupReport.ok === false &&
        dupReport.error === "ALREADY_REPORTED");
    const afterReport = await svc.listThread(
        { userId: BOB, username: "Alice" });
    check("A22 a reported DM is not auto-hidden (evidence kept)",
        afterReport.messages.some((m) => m.id === msgId));

    // Unfriend closes the thread.
    await svc.sendMessage(
        { userId: ALICE, username: "Dave", text: "hi dave" });
    store.removeFriendship(ALICE, DAVE);
    const unfriended = await svc.listThread(
        { userId: ALICE, username: "Dave" });
    check("A23 unfriending closes the thread",
        unfriended.ok === false &&
        unfriended.error === "NOT_FRIENDS");
    const aliceList = await svc.listConversations(ALICE);
    check("A24 the unfriended conversation leaves the list",
        !aliceList.conversations.some((c) => c.username === "Dave"));

    // ========================================================
    section("R. routes: /api/dm");

    const express = (await import("express")).default;
    const jwt = (await import("jsonwebtoken")).default;
    const { createDirectMessagesRouter } =
        await import("../routes/directMessages.routes.js");

    const rStore = new MemoryDirectMessageStore();
    rStore.addUser(ALICE, "Alice");
    rStore.addUser(BOB, "Bob");
    rStore.addUser(CAROL, "Carol");
    rStore.addFriendship(ALICE, BOB);
    const rSvc = new DirectMessageService({ store: rStore });

    const emitted = [];
    bindDmNotifier({
        to(room) {
            return {
                emit(event, payload) {
                    emitted.push({ room, event, payload });
                }
            };
        }
    });

    const app = express();
    app.use(express.json());
    app.use("/api/dm",
        createDirectMessagesRouter({ directMessageService: rSvc }));
    const tokenFor = (userId) => jwt.sign(
        { sub: userId, username: userId },
        process.env.ACCESS_TOKEN_SECRET,
        { expiresIn: "5m", issuer: "8ball-platform" });
    const server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    try {
        const base = `http://127.0.0.1:${server.address().port}`;
        const call = async (path, { method = "GET", id, body } = {}) => {
            const res = await fetch(`${base}${path}`, {
                method,
                headers: {
                    "Content-Type": "application/json",
                    ...(id
                        ? { Authorization: `Bearer ${tokenFor(id)}` }
                        : {})
                },
                body: body ? JSON.stringify(body) : undefined
            });
            return { status: res.status, body: await res.json() };
        };

        const noToken = await call("/api/dm/conversations");
        check("R1 no token is 401", noToken.status === 401);
        const noTokenSend = await call(
            "/api/dm/conversations/Bob/messages",
            { method: "POST", body: { text: "hi" } });
        check("R2 no token cannot send (401)",
            noTokenSend.status === 401);

        const okSend = await call(
            "/api/dm/conversations/Bob/messages",
            { method: "POST", id: ALICE, body: { text: "route hi" } });
        check("R3 friend send is 200, username-only shape",
            okSend.status === 200 && okSend.body.success === true &&
            okSend.body.message.body === "route hi" &&
            !hasForbiddenKey(okSend.body),
            JSON.stringify(okSend.body).slice(0, 200));
        check("R4 live dm:message went to the recipient room only",
            emitted.length === 1 &&
            emitted[0].room === `user:${BOB}` &&
            emitted[0].event === "dm:message" &&
            emitted[0].payload.username === "Alice" &&
            emitted[0].payload.message.mine === false &&
            !hasForbiddenKey(emitted[0].payload));

        const nonFriend = await call(
            "/api/dm/conversations/Alice/messages",
            { method: "POST", id: CAROL, body: { text: "hi" } });
        check("R5 non-friend send is 403 NOT_FRIENDS",
            nonFriend.status === 403 &&
            nonFriend.body.error === "NOT_FRIENDS");
        const nonFriendRead = await call(
            "/api/dm/conversations/Alice/messages", { id: CAROL });
        check("R6 non-friend thread read is 403",
            nonFriendRead.status === 403);
        const unknownName = await call(
            "/api/dm/conversations/Nobody/messages", { id: ALICE });
        check("R7 unknown name is 404",
            unknownName.status === 404 &&
            unknownName.body.error === "PLAYER_NOT_FOUND");

        const list = await call("/api/dm/conversations", { id: BOB });
        check("R8 conversation list + unread over HTTP",
            list.status === 200 && list.body.unreadCount === 1 &&
            list.body.conversations[0].username === "Alice");
        const readAll = await call(
            "/api/dm/conversations/Alice/read",
            { method: "POST", id: BOB });
        check("R9 mark-read over HTTP",
            readAll.status === 200 && readAll.body.marked === 1 &&
            (await call("/api/dm/conversations", { id: BOB }))
                .body.unreadCount === 0);

        const msgId2 = okSend.body.message.id;
        const outsider = await call(
            `/api/dm/messages/${msgId2}/report`,
            { method: "POST", id: CAROL, body: {} });
        check("R10 non-participant report is 404",
            outsider.status === 404);
        const reported = await call(
            `/api/dm/messages/${msgId2}/report`,
            { method: "POST", id: BOB, body: { reason: "rude" } });
        check("R11 recipient report is 200",
            reported.status === 200 && reported.body.reportCount === 1);
        const badId = await call(
            "/api/dm/messages/not-a-uuid/report",
            { method: "POST", id: BOB, body: {} });
        check("R12 a malformed message id is 404",
            badId.status === 404);
    } finally {
        resetDmNotifier();
        await new Promise((resolve) => server.close(resolve));
    }

    // ========================================================
    section("D. postgres: migration 078 end to end");

    const applied = await pool.query(
        `SELECT 1 FROM schema_migrations
          WHERE name = '078_friend_direct_messages.sql'`);
    check("D1 migration 078 is applied and recorded",
        applied.rows.length === 1);
    const tables = await pool.query(
        `SELECT table_name FROM information_schema.tables
          WHERE table_schema = 'public'
            AND table_name IN
                ('friend_dm_messages', 'friend_dm_reports')
          ORDER BY table_name`);
    check("D2 both DM tables exist",
        tables.rows.length === 2);

    const tag = Date.now().toString(36).slice(-5);
    const make = async (username) => {
        const r = await pool.query(
            `INSERT INTO users (username, email, password_hash, rating)
             VALUES ($1, $2, 'not-a-real-hash', 1234)
             RETURNING id, username`,
            [username, `${username.toLowerCase()}@test.local`]);
        return r.rows[0];
    };
    const ann = await make(`dm_ann_${tag}`);
    const ben = await make(`dm_ben_${tag}`);
    const cid = await make(`dm_cid_${tag}`);
    await pool.query(
        `INSERT INTO friendships
                (requester_id, addressee_id, status, accepted_at)
         VALUES ($1, $2, 'ACCEPTED', now())`,
        [ann.id, ben.id]);
    // A pending request is not a friendship.
    await pool.query(
        `INSERT INTO friendships (requester_id, addressee_id)
         VALUES ($1, $2)`,
        [cid.id, ann.id]);

    const moneyBefore = await pool.query(
        `SELECT (SELECT COUNT(*)::int FROM wallet_transactions) AS wt,
                (SELECT COUNT(*)::int FROM escrows) AS esc,
                (SELECT COUNT(*)::int FROM wallets) AS wal`);

    const pgSvc = new DirectMessageService({
        store: new PostgresDirectMessageStore(pool)
    });
    const pgSent = await pgSvc.sendMessage(
        { userId: ann.id, username: ben.username, text: "pg hello" });
    check("D3 friend DM lands on Postgres",
        pgSent.ok === true && pgSent.message.from === ann.username,
        JSON.stringify(pgSent));
    const pgPending = await pgSvc.sendMessage(
        { userId: cid.id, username: ann.username, text: "pending hi" });
    check("D4 a pending request cannot DM on Postgres",
        pgPending.ok === false && pgPending.error === "NOT_FRIENDS");
    const pgList = await pgSvc.listConversations(ben.id);
    check("D5 conversation + unread read back from Postgres",
        pgList.conversations.length === 1 &&
        pgList.conversations[0].username === ann.username &&
        pgList.unreadCount === 1);
    const pgThread = await pgSvc.listThread(
        { userId: ben.id, username: ann.username });
    check("D6 thread reads back oldest-first, mine flag right",
        pgThread.messages.length === 1 &&
        pgThread.messages[0].mine === false &&
        pgThread.messages[0].body === "pg hello");

    await pool.query(
        `INSERT INTO chat_blocks (blocker_id, blocked_id)
         VALUES ($1, $2)`,
        [ben.id, ann.id]);
    const pgBlocked = await pgSvc.sendMessage(
        { userId: ann.id, username: ben.username, text: "blocked?" });
    check("D7 chat_blocks honoured on Postgres (either direction)",
        pgBlocked.ok === false &&
        pgBlocked.error === "CANNOT_MESSAGE");
    await pool.query(
        `DELETE FROM chat_blocks
          WHERE blocker_id = $1 AND blocked_id = $2`,
        [ben.id, ann.id]);

    await pool.query(
        `INSERT INTO chat_mutes (user_id, muted_until, mute_count)
         VALUES ($1, now() + interval '5 minutes', 1)`,
        [ann.id]);
    const pgMuted = await pgSvc.sendMessage(
        { userId: ann.id, username: ben.username, text: "muted?" });
    check("D8 chat_mutes honoured on Postgres",
        pgMuted.ok === false && pgMuted.error === "MUTED");
    await pool.query(
        `UPDATE chat_mutes SET muted_until = now() - interval '1 minute'
          WHERE user_id = $1`,
        [ann.id]);

    const pgMarked = await pgSvc.markRead(
        { userId: ben.id, username: ann.username });
    check("D9 mark-read persists on Postgres",
        pgMarked.ok === true && pgMarked.marked === 1 &&
        (await pgSvc.listConversations(ben.id)).unreadCount === 0);
    const pgReport = await pgSvc.reportMessage({
        reporterId: ben.id,
        messageId: pgSent.message.id,
        reason: "rude"
    });
    check("D10 report persists on Postgres, once only",
        pgReport.ok === true && pgReport.reportCount === 1 &&
        (await pgSvc.reportMessage({
            reporterId: ben.id, messageId: pgSent.message.id
        })).error === "ALREADY_REPORTED");

    const moneyAfter = await pool.query(
        `SELECT (SELECT COUNT(*)::int FROM wallet_transactions) AS wt,
                (SELECT COUNT(*)::int FROM escrows) AS esc,
                (SELECT COUNT(*)::int FROM wallets) AS wal`);
    check("D11 conservation: no wallet/escrow rows created",
        JSON.stringify(moneyAfter.rows[0]) ===
            JSON.stringify(moneyBefore.rows[0]),
        `${JSON.stringify(moneyBefore.rows[0])} -> ` +
        JSON.stringify(moneyAfter.rows[0]));

    // ========================================================
    section("S. source wiring");

    const serverJs = read("server/server.js");
    check("S1 server.js mounts /api/dm with the service",
        serverJs.includes('app.use("/api/dm"') &&
        serverJs.includes("createDirectMessagesRouter") &&
        serverJs.includes("PostgresDirectMessageStore"));
    check("S2 server.js binds the DM notifier to io",
        serverJs.includes("bindDirectMessageNotifier(io)"));
    const drawer = read("src/game3d/ui/ChatDrawer.js");
    check("S3 drawer has no not-available DM note, no innerHTML",
        !drawer.includes("Private messages are not available yet") &&
        !drawer.includes("innerHTML") &&
        drawer.includes("dm:message"));
    const migration = read(
        "database/migrations/078_friend_direct_messages.sql")
        .replace(/--.*$/gm, "");
    check("S4 migration 078 creates the two DM tables, no money",
        (migration.match(/CREATE TABLE/g) || []).length === 2 &&
        !/wallet|escrow|withdrawal|deposit|ledger/i.test(migration));
    const main = read("src/game3d/main3d.js");
    check("S5 main3d injects DirectMessageClient into the drawer",
        main.includes("dmClient: DirectMessageClient"));

    } catch (error) {
        dbError = error;
    }
} finally {
    try { if (pool) await pool.end(); } catch { /* closed */ }
    try {
        appPool = (await import("../config/database.js")).default;
        if (appPool) await appPool.end();
    } catch { /* never imported */ }
    await cleanupScratchDatabase(scratch);
}

if (dbError) {
    console.error("\n  SECTION CRASHED:", dbError);
    console.log(
        `\nFRIEND DIRECT MESSAGES: ${passed} passed, ` +
        `${failed} failed (CRASHED)\n`);
    process.exitCode = 1;
} else {
    console.log(
        `\nFRIEND DIRECT MESSAGES: ${passed} passed, ${failed} failed\n`);
    process.exitCode = failed === 0 ? 0 : 1;
}
