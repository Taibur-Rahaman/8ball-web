// ============================================================
// CLUB CHAT REPORT (Step 187, 2026-12-19)
// ============================================================
//
// Step 186 gave club chat a Block button and proved Report
// was genuinely unsupported server-side: the only report
// route was Global Chat's, and the per-club in-memory store
// had no getMessage / insertReport / hideMessage. This
// suite pins the fix: club Report with Global Chat
// semantics, as far as the ephemeral club store honestly
// allows (reports and hides are lost on restart, like the
// club history itself).
//
//   * A  service: a member's report counts; a repeat is
//        ALREADY_REPORTED, not counted twice; own messages
//        CANNOT_REPORT_OWN; system lines CANNOT_REPORT;
//        unknown ids MESSAGE_NOT_FOUND; an over-long reason
//        INVALID_REASON; the third distinct reporter hides
//        the message from EVERY member's history, the
//        author's included; a report after the hide is
//        still recorded (Global semantics); no user id in
//        any result
//   * B  gates: a non-member gets NOT_A_MEMBER for a real
//        id and a made-up id alike (no probing); an unknown
//        club is CLUB_NOT_FOUND; an id minted by another
//        club is MESSAGE_NOT_FOUND in this one
//   * R  routes: POST /api/clubs/:id/chat/:messageId/report
//        - 401 without a token, 200 {reportCount, hidden},
//        409 duplicate, 404 unknown id, 400 own / system /
//        non-member
//   * D  real Postgres (scratch, disposable): ClubService
//        wired with db as server.js wires it - membership
//        from club_members, three member reports hide the
//        message, a non-member is refused
//   * L  live announce (Step 191): the hiding report - and
//        only that report - emits clubChat:messageHidden
//        {clubId, id} to the club room; the room join is
//        membership-gated on the handshake identity (a
//        non-member and an unknown club answer identically
//        and hear nothing); a member who left after joining
//        is skipped at emit time; newlyHidden never crosses
//        the wire
//   * S  source: the route is declared, the store carries
//        the three report methods, ChatClient posts to the
//        club route, ClubsView renders text only, and no
//        new migration was added for this
//
// The DB section skips cleanly without a disposable
// database; the run then reports the skip, not a pass.
//
// Run: node server/tests/ClubChatReportTest.js
//      npm test -- --filter=ClubChatReport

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

console.log("\nCLUB CHAT REPORT\n");

// A club-chat payload must never carry one of these (the
// ClubChatBlockTest list).
const FORBIDDEN_KEYS =
    ["authorUserId", "userId", "user_id", "reporterId",
        "balance", "wallet", "secret", "token"];
const hasForbiddenKey = (value) => {
    const text = JSON.stringify(value);
    return FORBIDDEN_KEYS.some((k) => text.includes(`"${k}"`));
};

const bodies = (history) =>
    history.messages.map((m) => m.body);

// ============================================================
// DATABASE - scratch only (ClubChatBlockTest shape: create,
// then try { migrate; redirect; all work } finally { end
// pools; cleanup })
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
            "database was available. The Postgres claims " +
            "(membership from club_members gating the report) " +
            "are NOT verified by this run.\n");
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
    const { default: ClubService } =
        await import("../services/ClubService.js");
    const { createClubsRouter } =
        await import("../routes/clubs.routes.js");

    pool = await scratchPool(scratch);

    const accounts = new Map([
        ["owner", "Owner"],
        ["author", "Author"],
        ["member2", "MemberTwo"],
        ["member3", "MemberThree"],
        ["member4", "MemberFour"],
        ["stale", "StaleMember"],
        ["outsider", "Outsider"],
        ["rival", "Rival"]
    ].map(([id, username]) => [id, {
        username,
        created_at: new Date("2026-01-01"),
        matches_played: 99
    }]));
    const makeClubs = () => new ClubService({
        getAccount: async (userId) =>
            accounts.get(userId) || null
    });

    // ========================================================
    // A. SERVICE - Global report semantics in club chat
    // ========================================================

    section("service: report counts, refusals, auto-hide");

    {
        const clubs = makeClubs();
        const made = clubs.createClub(
            { ownerId: "owner", name: "Breakers" });
        const clubId = made.club.id;
        for (const id of ["author", "member2", "member3", "member4"]) {
            clubs.joinClub(clubId, id);
        }

        const t0 = Date.parse("2026-12-19T10:00:00Z");
        const posted = await clubs.postChat(
            clubId, "author", "report me", t0);
        await clubs.postChat(clubId, "owner", "keep me", t0);
        const messageId = posted.message.id;

        check("A1 the posted message carries a public id",
            typeof messageId === "string" &&
            messageId.startsWith(`club-${clubId}-`),
            JSON.stringify(posted));

        const first = await clubs.reportChatMessage(
            clubId, "owner", messageId);
        check("A2 a member's first report counts, not hidden",
            first.ok === true && first.reportCount === 1 &&
            first.hidden === false,
            JSON.stringify(first));
        check("A3 the report result carries no user id",
            !hasForbiddenKey(first), JSON.stringify(first));

        const repeat = await clubs.reportChatMessage(
            clubId, "owner", messageId);
        check("A4 a repeat report is ALREADY_REPORTED",
            repeat.ok === false &&
            repeat.error === "ALREADY_REPORTED",
            JSON.stringify(repeat));

        const own = await clubs.reportChatMessage(
            clubId, "author", messageId);
        check("A5 reporting your own message is refused",
            own.ok === false && own.error === "CANNOT_REPORT_OWN",
            JSON.stringify(own));

        const unknown = await clubs.reportChatMessage(
            clubId, "owner", `club-${clubId}-9999`);
        check("A6 an unknown id is MESSAGE_NOT_FOUND",
            unknown.ok === false &&
            unknown.error === "MESSAGE_NOT_FOUND",
            JSON.stringify(unknown));

        const badReason = await clubs.reportChatMessage(
            clubId, "member2", messageId, "x".repeat(201));
        check("A7 an over-long reason is INVALID_REASON",
            badReason.ok === false &&
            badReason.error === "INVALID_REASON",
            JSON.stringify(badReason));

        // The refused reports above counted for nothing:
        // member2 is the second distinct reporter, member3
        // the third - and the third hides it.
        const second = await clubs.reportChatMessage(
            clubId, "member2", messageId, "spam");
        check("A8 a second distinct reporter counts to 2",
            second.ok === true && second.reportCount === 2 &&
            second.hidden === false,
            JSON.stringify(second));
        check("A9 still in history at 2 reports",
            bodies(await clubs.listChat(clubId, "owner"))
                .includes("report me"));

        const third = await clubs.reportChatMessage(
            clubId, "member3", messageId);
        check("A10 the third distinct reporter hides it",
            third.ok === true && third.reportCount === 3 &&
            third.hidden === true,
            JSON.stringify(third));

        for (const viewer of ["owner", "author", "member4"]) {
            check(`A11 hidden from ${viewer} history too`,
                bodies(await clubs.listChat(clubId, viewer))
                    .join("|") === "keep me",
                bodies(await clubs.listChat(clubId, viewer))
                    .join("|"));
        }

        // Global semantics: a report on an already-hidden
        // message is still recorded; hidden stays true.
        const fourth = await clubs.reportChatMessage(
            clubId, "member4", messageId);
        check("A12 a report after the hide is still recorded",
            fourth.ok === true && fourth.reportCount === 4 &&
            fourth.hidden === true,
            JSON.stringify(fourth));
        check("A13 and the message stays out of history",
            bodies(await clubs.listChat(clubId, "owner"))
                .join("|") === "keep me");
    }

    section("service: system lines cannot be reported");

    {
        const clubs = makeClubs();
        const made = clubs.createClub(
            { ownerId: "owner", name: "Breakers" });
        const clubId = made.club.id;
        clubs.joinClub(clubId, "author");
        const rivalClub = clubs.createClub(
            { ownerId: "rival", name: "Sharks" });
        const thrown = clubs.throwChallenge({
            fromClubId: clubId,
            toClubId: rivalClub.club.id,
            byUserId: "author",
            format: "duel"
        });
        clubs.acceptChallenge(thrown.challenge.id, "rival");
        await clubs.recordChallengeResult(
            thrown.challenge.id, clubId);

        const history = await clubs.listChat(clubId, "owner");
        const system = history.messages.find(
            (m) => m.kind === "system");
        check("A14 a system line exists to try reporting",
            Boolean(system && system.id),
            JSON.stringify(history).slice(0, 200));

        const result = await clubs.reportChatMessage(
            clubId, "owner", system.id);
        check("A15 a system line is CANNOT_REPORT",
            result.ok === false &&
            result.error === "CANNOT_REPORT",
            JSON.stringify(result));
        check("A16 the system line stays in history",
            bodies(await clubs.listChat(clubId, "owner"))
                .some((b) => /beat/.test(b)));
    }

    // ========================================================
    // B. GATES - membership first, no probing
    // ========================================================

    section("gates: non-members cannot report or probe");

    {
        const clubs = makeClubs();
        const made = clubs.createClub(
            { ownerId: "owner", name: "Breakers" });
        const clubId = made.club.id;
        clubs.joinClub(clubId, "author");
        const rivalClub = clubs.createClub(
            { ownerId: "rival", name: "Sharks" });

        const t0 = Date.parse("2026-12-19T10:00:00Z");
        const posted = await clubs.postChat(
            clubId, "author", "members only", t0);
        const rivalPosted = await clubs.postChat(
            rivalClub.club.id, "rival", "rival line", t0);

        const realId = await clubs.reportChatMessage(
            clubId, "outsider", posted.message.id);
        const fakeId = await clubs.reportChatMessage(
            clubId, "outsider", `club-${clubId}-9999`);
        check("B1 a non-member is refused for a real id",
            realId.ok === false &&
            realId.error === "NOT_A_MEMBER",
            JSON.stringify(realId));
        check("B2 ... and identically for a made-up id " +
            "(no probing)",
            fakeId.ok === false &&
            fakeId.error === "NOT_A_MEMBER",
            JSON.stringify(fakeId));
        check("B3 the refused reports counted for nothing",
            (await clubs.reportChatMessage(
                clubId, "owner", posted.message.id))
                .reportCount === 1);

        const noClub = await clubs.reportChatMessage(
            "no-such-club", "owner", posted.message.id);
        check("B4 an unknown club is CLUB_NOT_FOUND",
            noClub.ok === false &&
            noClub.error === "CLUB_NOT_FOUND",
            JSON.stringify(noClub));

        const crossClub = await clubs.reportChatMessage(
            clubId, "owner", rivalPosted.message.id);
        check("B5 another club's message id is not found here",
            crossClub.ok === false &&
            crossClub.error === "MESSAGE_NOT_FOUND",
            JSON.stringify(crossClub));
    }

    // White-box: reports must not outlive a pruned message.
    section("store: pruning drops reports with the message");

    {
        const clubs = makeClubs();
        const made = clubs.createClub(
            { ownerId: "owner", name: "Breakers" });
        const clubId = made.club.id;
        clubs.joinClub(clubId, "author");
        const posted = await clubs.postChat(
            clubId, "author", "soon pruned",
            Date.parse("2026-12-19T10:00:00Z"));
        await clubs.reportChatMessage(
            clubId, "owner", posted.message.id);

        const store = clubs._chatFor(clubId).store;
        check("W1 the report is held against the message",
            store.reports.get(posted.message.id)?.size === 1);
        await store.pruneOlderThan(
            new Date(Date.now() + 60_000));
        check("W2 pruning the message drops its reports",
            store.reports.size === 0 &&
            store.messages.length === 0);
    }

    // ========================================================
    // R. ROUTES - the token's player is the reporter
    // ========================================================

    section("routes: POST report, Global's statuses");

    {
        const express = (await import("express")).default;
        const jwt = (await import("jsonwebtoken")).default;

        const clubs = makeClubs();
        const made = clubs.createClub(
            { ownerId: "owner", name: "Routers" });
        const clubId = made.club.id;
        for (const id of ["author", "member2", "member3"]) {
            clubs.joinClub(clubId, id);
        }
        const t0 = Date.now() - 10_000;
        const posted = await clubs.postChat(
            clubId, "author", "route report me", t0);
        const messageId = posted.message.id;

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
            const report = async (id, mid, body = {}) => {
                const res = await fetch(
                    `${base}/api/clubs/${clubId}/chat/` +
                    `${encodeURIComponent(mid)}/report`,
                    {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            ...(id
                                ? { Authorization:
                                    `Bearer ${tokenFor(id)}` }
                                : {})
                        },
                        body: JSON.stringify(body)
                    });
                return { status: res.status, body: await res.json() };
            };

            const denied = await report(null, messageId);
            check("R1 no token is 401", denied.status === 401);

            const first = await report("owner", messageId);
            check("R2 a member's report is 200 with the count",
                first.status === 200 &&
                first.body.success === true &&
                first.body.reportCount === 1 &&
                first.body.hidden === false,
                JSON.stringify(first.body));
            check("R3 the response carries no user id",
                !hasForbiddenKey(first.body),
                JSON.stringify(first.body));

            const duplicate = await report("owner", messageId);
            check("R4 a duplicate is 409 ALREADY_REPORTED",
                duplicate.status === 409 &&
                duplicate.body.error === "ALREADY_REPORTED",
                JSON.stringify(duplicate));

            const own = await report("author", messageId);
            check("R5 own message is 400 CANNOT_REPORT_OWN",
                own.status === 400 &&
                own.body.error === "CANNOT_REPORT_OWN",
                JSON.stringify(own));

            const unknown = await report(
                "owner", `club-${clubId}-9999`);
            check("R6 an unknown id is 404 MESSAGE_NOT_FOUND",
                unknown.status === 404 &&
                unknown.body.error === "MESSAGE_NOT_FOUND",
                JSON.stringify(unknown));

            const outsider = await report("outsider", messageId);
            check("R7 a non-member is 400 NOT_A_MEMBER",
                outsider.status === 400 &&
                outsider.body.error === "NOT_A_MEMBER",
                JSON.stringify(outsider));

            await report("member2", messageId, { reason: "spam" });
            const third = await report("member3", messageId);
            check("R8 the third distinct report hides it",
                third.status === 200 &&
                third.body.reportCount === 3 &&
                third.body.hidden === true,
                JSON.stringify(third.body));

            const historyRes = await fetch(
                `${base}/api/clubs/${clubId}/chat`,
                { headers: { Authorization:
                    `Bearer ${tokenFor("author")}` } });
            const history = await historyRes.json();
            check("R9 history no longer carries the message",
                !bodies(history).includes("route report me"),
                bodies(history).join("|"));
        } finally {
            await new Promise((resolve) => server.close(resolve));
        }
    }

    // ========================================================
    // D. POSTGRES - membership from club_members
    // ========================================================

    section("database: db-backed membership gates the report");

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
            await pool.query(
                `UPDATE users SET created_at =
                    NOW() - INTERVAL '30 days',
                    matches_played = 20 WHERE id = $1`, [id]);
            return { id, username: rows[0].username };
        }

        const owner = await dbUser("ccrowner");
        const author = await dbUser("ccrauthor");
        const member2 = await dbUser("ccrmember");
        const member3 = await dbUser("ccrmember");
        const outsider = await dbUser("ccroutsider");

        // Wired as server.js wires it: db pool for clubs /
        // club_members, getAccount SQL for chat accounts.
        const clubs = new ClubService({
            getAccount: async (userId) => {
                const { rows } = await pool.query(
                    `SELECT username, created_at, matches_played
                       FROM users WHERE id = $1`,
                    [userId]
                );
                return rows[0] || null;
            },
            db: pool
        });

        const made = await clubs.createClub(
            { ownerId: owner.id, name: "Pg Breakers" });
        const clubId = made.club.id;
        await clubs.joinClub(clubId, author.id);
        await clubs.joinClub(clubId, member2.id);
        await clubs.joinClub(clubId, member3.id);

        const posted = await clubs.postChat(
            clubId, author.id, "pg report me", Date.now());
        const messageId = posted.message.id;

        const refused = await clubs.reportChatMessage(
            clubId, outsider.id, messageId);
        check("D1 a non-member (club_members) is refused",
            refused.ok === false &&
            refused.error === "NOT_A_MEMBER",
            JSON.stringify(refused));

        const first = await clubs.reportChatMessage(
            clubId, owner.id, messageId);
        const second = await clubs.reportChatMessage(
            clubId, member2.id, messageId);
        const third = await clubs.reportChatMessage(
            clubId, member3.id, messageId);
        check("D2 three member reports hide the message",
            first.reportCount === 1 && second.reportCount === 2 &&
            third.reportCount === 3 && third.hidden === true,
            JSON.stringify([first, second, third]));
        check("D3 history excludes it for the author too",
            !bodies(await clubs.listChat(clubId, author.id))
                .includes("pg report me"));

        // No report table was written: club reports are
        // in-memory by design (ephemeral, like the history).
        const rows = await pool.query(
            `SELECT COUNT(*)::int AS n FROM chat_reports`);
        check("D4 nothing landed in Global's chat_reports",
            rows.rows[0].n === 0);
    }

    // ========================================================
    // L. LIVE ANNOUNCE (Step 191) - members hear the hide,
    //    nobody else hears anything
    // ========================================================

    section("live announce: club room, gated join, one emit");

    {
        const notifier = await import(
            "../net/clubChatNotifier.js");
        const { registerClubChatSocket } = await import(
            "../socket/clubChatSocket.js");
        const express = (await import("express")).default;
        const jwt = (await import("jsonwebtoken")).default;
        const tick = () => new Promise(
            (resolve) => setTimeout(resolve, 25));

        const clubs = makeClubs();
        const made = clubs.createClub(
            { ownerId: "owner", name: "Live Breakers" });
        const clubId = made.club.id;
        for (const id of ["author", "member2", "member3",
                "member4", "stale"]) {
            clubs.joinClub(clubId, id);
        }
        const rivalClub = clubs.createClub(
            { ownerId: "rival", name: "Live Sharks" });

        // Fake sockets with the socket.io surface the code
        // uses: data.userId (the verified handshake), on,
        // join/leave a room, emit to this socket.
        const makeSocket = (userId) => {
            const socket = {
                data: { userId },
                rooms: new Set(),
                received: [],
                handlers: {},
                on(event, fn) { socket.handlers[event] = fn; },
                join(room) { socket.rooms.add(room); },
                leave(room) { socket.rooms.delete(room); },
                emit(event, payload) {
                    socket.received.push({ event, payload });
                }
            };
            registerClubChatSocket(socket,
                { clubService: clubs });
            return socket;
        };
        const ownerSock = makeSocket("owner");
        const authorSock = makeSocket("author");
        const staleSock = makeSocket("stale");
        const outsiderSock = makeSocket("outsider");
        const rivalSock = makeSocket("rival");
        const allSocks = [ownerSock, authorSock, staleSock,
            outsiderSock, rivalSock];
        const hides = (sock) => sock.received.filter(
            (r) => r.event === "clubChat:messageHidden");
        const joinedAck = (sock) => sock.received.filter(
            (r) => r.event === "clubChat:joined").at(-1);

        // Members join their club's room; the ack is
        // {clubId, joined} and nothing else.
        await ownerSock.handlers["clubChat:join"]({ clubId });
        await authorSock.handlers["clubChat:join"]({ clubId });
        await staleSock.handlers["clubChat:join"]({ clubId });
        check("L1 a member joins the club room",
            ownerSock.rooms.has(notifier.clubChatRoom(clubId)) &&
            joinedAck(ownerSock).payload.joined === true &&
            Object.keys(joinedAck(ownerSock).payload)
                .sort().join() === "clubId,joined",
            JSON.stringify(joinedAck(ownerSock)));

        // A non-member is refused and never enters the room;
        // an unknown club answers identically (no probing).
        await outsiderSock.handlers["clubChat:join"]({ clubId });
        const refusedAck = joinedAck(outsiderSock).payload;
        await outsiderSock.handlers["clubChat:join"](
            { clubId: "no-such-club" });
        const unknownAck = joinedAck(outsiderSock).payload;
        check("L2 a non-member join is refused, room not entered",
            refusedAck.joined === false &&
            outsiderSock.rooms.size === 0,
            JSON.stringify(refusedAck));
        check("L3 an unknown club answers identically " +
            "(joined:false, same keys - no probing)",
            unknownAck.joined === false &&
            Object.keys(unknownAck).sort().join() ===
                Object.keys(refusedAck).sort().join(),
            JSON.stringify(unknownAck));

        // Another club's member joins only their own room.
        await rivalSock.handlers["clubChat:join"](
            { clubId: rivalClub.club.id });
        check("L4 a rival member is in the rival room only",
            rivalSock.rooms.has(
                notifier.clubChatRoom(rivalClub.club.id)) &&
            !rivalSock.rooms.has(notifier.clubChatRoom(clubId)));

        // The stale member leaves the club AFTER joining the
        // room: still seated in the room, no longer a member.
        clubs.leaveClub(clubId, "stale");
        check("L5 the gate now refuses the departed member",
            await clubs.canUseClubChat(clubId, "stale") ===
                false &&
            await clubs.canUseClubChat(clubId, "owner") ===
                true &&
            await clubs.canUseClubChat("no-such-club",
                "owner") === false &&
            await clubs.canUseClubChat("", "owner") === false &&
            staleSock.rooms.has(notifier.clubChatRoom(clubId)));

        // Fake io over the same sockets, wired as server.js
        // wires it: bind + membership re-check at emit time.
        const fakeIo = {
            to(room) {
                return { emit(event, payload) {
                    for (const s of allSocks) {
                        if (s.rooms.has(room)) {
                            s.emit(event, payload);
                        }
                    }
                } };
            },
            in(room) {
                return { fetchSockets: async () =>
                    allSocks.filter((s) => s.rooms.has(room)) };
            }
        };
        notifier.bind(fakeIo);
        notifier.setMembershipCheck((c, u) =>
            clubs.canUseClubChat(c, u));

        try {
            const t0 = Date.now() - 10_000;
            const posted = await clubs.postChat(
                clubId, "author", "hide me live", t0);
            const messageId = posted.message.id;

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
                const report = async (id) => {
                    const res = await fetch(
                        `${base}/api/clubs/${clubId}/chat/` +
                        `${encodeURIComponent(messageId)}/report`,
                        {
                            method: "POST",
                            headers: {
                                "Content-Type":
                                    "application/json",
                                Authorization:
                                    `Bearer ${tokenFor(id)}`
                            },
                            body: JSON.stringify({})
                        });
                    return { status: res.status,
                        body: await res.json() };
                };

                // Reports 1 and 2: counted, not hidden, and
                // NOT announced - the room hears nothing yet.
                await report("owner");
                await report("member2");
                await tick();
                check("L6 no announce before the threshold",
                    allSocks.every((s) => hides(s).length === 0));

                // Report 3 hides: exactly one announce, to
                // still-members in the room only.
                const third = await report("member3");
                await tick();
                check("L7 the hiding report announces once " +
                    "to connected members",
                    hides(ownerSock).length === 1 &&
                    hides(authorSock).length === 1,
                    JSON.stringify(ownerSock.received));
                check("L8 the payload is {clubId, id} only - " +
                    "no user id, reporter, or money figure",
                    Object.keys(hides(ownerSock)[0].payload)
                        .sort().join() === "clubId,id" &&
                    hides(ownerSock)[0].payload.clubId ===
                        clubId &&
                    hides(ownerSock)[0].payload.id ===
                        messageId &&
                    !hasForbiddenKey(hides(ownerSock)[0].payload),
                    JSON.stringify(hides(ownerSock)[0].payload));
                check("L9 a non-member, a rival member and a " +
                    "departed member receive NOTHING",
                    hides(outsiderSock).length === 0 &&
                    hides(rivalSock).length === 0 &&
                    hides(staleSock).length === 0);
                check("L10 newlyHidden never crosses the wire",
                    third.status === 200 &&
                    third.body.hidden === true &&
                    !("newlyHidden" in third.body),
                    JSON.stringify(third.body));

                // Report 4 on the already-hidden message is
                // recorded but announces nothing again.
                const fourth = await report("member4");
                await tick();
                check("L11 a report after the hide announces " +
                    "nothing again",
                    fourth.body.reportCount === 4 &&
                    hides(ownerSock).length === 1 &&
                    hides(authorSock).length === 1);
            } finally {
                await new Promise((resolve) =>
                    server.close(resolve));
            }

            // Service level: newlyHidden is true exactly on
            // the threshold-crossing report.
            const posted2 = await clubs.postChat(
                clubId, "author", "second line", t0 + 4_000);
            const flags = [];
            for (const id of ["owner", "member2", "member3",
                    "member4"]) {
                flags.push((await clubs.reportChatMessage(
                    clubId, id, posted2.message.id)).newlyHidden);
            }
            check("L12 newlyHidden fires exactly once, at " +
                "the threshold",
                flags.join() === "false,false,true,false",
                flags.join());
        } finally {
            notifier.reset();
        }

        check("L13 unbound, the announce is a silent no-op",
            notifier.isBound() === false &&
            notifier.announceClubMessageHidden(
                clubId, "club-x-1") === false);
    }

    // ========================================================
    // S. SOURCE - wiring, read as text
    // ========================================================

    section("source: route, store, client, view");

    {
        const clubService = read("server/services/ClubService.js");
        const clubsRoutes = read("server/routes/clubs.routes.js");
        const chatClient = read("src/network/ChatClient.js");
        const clubsView = read("src/game3d/ui/ClubsView.js");

        check("S1 the club report route is declared",
            clubsRoutes.includes(
                'router.post("/:id/chat/:messageId/report"'));
        check("S2 the in-memory store carries the report trio",
            clubService.includes("async getMessage(messageId)") &&
            clubService.includes("async insertReport(") &&
            clubService.includes("async hideMessage(messageId)"));
        check("S3 history excludes hidden rows in the store",
            clubService.includes("!m.hidden_at"));
        check("S4 ChatClient posts to the club report route",
            chatClient.includes("reportClubMessage(clubId") &&
            chatClient.includes("/report`"));
        check("S5 ClubsView has a Report button, text only",
            clubsView.includes('"Report"') &&
            !clubsView.includes("innerHTML"));
        check("S6 no new migration was added for this",
            !fs.readdirSync(path.join(REPO_ROOT,
                "database/migrations"))
                .some((name) => /club.*report|report.*club/i
                    .test(name)));

        // Step 191 live announce wiring.
        const serverJs = read("server/server.js");
        const clubSocket = read("server/socket/clubChatSocket.js");
        const clubNotifier = read("server/net/clubChatNotifier.js");
        check("S7 server.js binds the club notifier with the " +
            "membership re-check and registers the socket",
            serverJs.includes("bindClubChatNotifier(io)") &&
            serverJs.includes("setClubChatMembershipCheck") &&
            serverJs.includes(
                "registerClubChatSocket(socket, { clubService })"));
        check("S8 the join gate judges the handshake identity, " +
            "never a payload user id",
            clubSocket.includes("socket.data.userId") &&
            clubSocket.includes("canUseClubChat") &&
            !/(?<!socket\.)\bdata\.userId/.test(clubSocket));
        check("S9 the route announces on newlyHidden and the " +
            "notifier emits clubChat:messageHidden",
            clubsRoutes.includes("announceClubMessageHidden(") &&
            clubNotifier.includes('"clubChat:messageHidden"'));
    }

} catch (error) {
    dbError = error;
} finally {

    // End BOTH pools before dropping the scratch database
    // (ClubChatBlockTest pattern).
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
        `\nCLUB CHAT REPORT: ${passed} passed, ` +
        `${failed} failed (SECTION CRASHED)\n`);
    process.exitCode = 1;
} else {
    console.log(
        `\nCLUB CHAT REPORT: ${passed} passed, ${failed} failed\n`);
    process.exitCode = failed === 0 ? 0 : 1;
}
