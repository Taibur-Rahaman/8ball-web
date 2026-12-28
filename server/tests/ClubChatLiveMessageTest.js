// ============================================================
// CLUB CHAT LIVE NEW-MESSAGE ANNOUNCE (Step 195, 2026-12-19)
// ============================================================
//
// Step 191/193 made only the auto-hide live: a new club
// message reached other members on their next history
// fetch. This suite pins the live half for new messages:
//
//   * A  route: an accepted POST /api/clubs/:id/chat
//        announces clubChat:message {clubId, message} to
//        the club room, message being exactly the public
//        history shape (id, username, body, kind,
//        createdAt, featuredBadge) - no user id, hidden
//        point, wallet or secret field, even if the
//        caller handed the notifier more
//   * B  who hears it: still-members in the room,
//        including the author (Global Chat parity; the
//        posting client dedupes by id against its
//        refetch). A viewer who blocked the author (the
//        one chat_blocks list, Step 186), a member who
//        left after joining, a non-member and another
//        club's member receive NOTHING
//   * C  refused posts announce nothing; fail-closed:
//        no membership check, or an author with no block
//        check, emits nothing; a check that throws skips
//        that socket only; unbound/malformed is a no-op
//   * S  source: server.js wires the same
//        chatService.isBlocked predicate Global Chat
//        uses, the route announces with the token subject
//        as the internal author id, both clients listen
//        text-only, no new migration
//
// Client append/dedupe/cleanup is pinned in
// Ws5UiViewsTest K and ChatDrawerTest I. Membership from
// club_members and the real chat_blocks lookup are pinned
// by ClubChatReportTest / ClubChatBlockTest on disposable
// Postgres; this suite drives the in-memory service with
// the same predicates server.js injects, so it needs no
// database.
//
// Run: node server/tests/ClubChatLiveMessageTest.js

// Step 197 (2026-12-19): SEVER THE APPLICATION DATABASE FIRST.
// This suite reaches server/config/database.js (through the
// modules it imports) and creates no scratch database, so its
// application pool was built from .env's DB_* - which the
// runner hands every suite. No current path queries it;
// severed, a future one fails locally instead of reaching
// that server. (ApplicationPoolSeveranceTest R1.)
import "./support/severApplicationDatabase.js";

// Dummy token secrets for the route section (the
// authenticate middleware reads them at import). Dummies
// for this suite, never real secrets; process env only.
process.env.ACCESS_TOKEN_SECRET ||= "test-dummy-secret-123";
process.env.REFRESH_TOKEN_SECRET ||= "test-dummy-refresh-123";

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

console.log("\nCLUB CHAT LIVE MESSAGE\n");

const FORBIDDEN_KEYS =
    ["authorUserId", "userId", "user_id", "hiddenPoint",
        "balance", "wallet", "secret", "token"];
const hasForbiddenKey = (value) => {
    const text = JSON.stringify(value);
    return FORBIDDEN_KEYS.some((k) => text.includes(`"${k}"`));
};
const tick = () => new Promise(
    (resolve) => setTimeout(resolve, 25));

const { default: ClubService } =
    await import("../services/ClubService.js");
const { createClubsRouter } =
    await import("../routes/clubs.routes.js");
const notifier = await import("../net/clubChatNotifier.js");
const { registerClubChatSocket } = await import(
    "../socket/clubChatSocket.js");
const express = (await import("express")).default;
const jwt = (await import("jsonwebtoken")).default;

const accounts = new Map([
    ["owner", "Owner"],
    ["author", "Author"],
    ["blocker", "Blocker"],
    ["stale", "StaleMember"],
    ["outsider", "Outsider"],
    ["rival", "Rival"]
].map(([id, username]) => [id, {
    username,
    created_at: new Date("2026-01-01"),
    matches_played: 99
}]));
const clubs = new ClubService({
    getAccount: async (userId) => accounts.get(userId) || null
});
const made = clubs.createClub(
    { ownerId: "owner", name: "Live Breakers" });
const clubId = made.club.id;
for (const id of ["author", "blocker", "stale"]) {
    clubs.joinClub(clubId, id);
}
const rivalClub = clubs.createClub(
    { ownerId: "rival", name: "Live Sharks" });

// Fake sockets with the socket.io surface the code uses.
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
    registerClubChatSocket(socket, { clubService: clubs });
    return socket;
};
const ownerSock = makeSocket("owner");
const authorSock = makeSocket("author");
const blockerSock = makeSocket("blocker");
const staleSock = makeSocket("stale");
const outsiderSock = makeSocket("outsider");
const rivalSock = makeSocket("rival");
const allSocks = [ownerSock, authorSock, blockerSock,
    staleSock, outsiderSock, rivalSock];
const live = (sock) => sock.received.filter(
    (r) => r.event === "clubChat:message");

for (const sock of [ownerSock, authorSock, blockerSock,
        staleSock]) {
    await sock.handlers["clubChat:join"]({ clubId });
}
await outsiderSock.handlers["clubChat:join"]({ clubId });
await rivalSock.handlers["clubChat:join"](
    { clubId: rivalClub.club.id });
// Departed after joining: still seated, no longer a member.
clubs.leaveClub(clubId, "stale");

const fakeIo = {
    to(room) {
        return { emit(event, payload) {
            for (const s of allSocks) {
                if (s.rooms.has(room)) s.emit(event, payload);
            }
        } };
    },
    in(room) {
        return { fetchSockets: async () =>
            allSocks.filter((s) => s.rooms.has(room)) };
    }
};
// Wired as server.js wires it: membership re-check plus
// the block predicate over the one block list. Blocker
// has blocked Author.
const blockedPairs = new Set(["blocker>author"]);
notifier.bind(fakeIo);
notifier.setMembershipCheck((c, u) =>
    clubs.canUseClubChat(c, u));
notifier.setViewerBlockCheck(async (viewer, author) =>
    blockedPairs.has(`${viewer}>${author}`));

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
const base = `http://127.0.0.1:${server.address().port}`;
const post = async (userId, text, id = clubId) => {
    const res = await fetch(`${base}/api/clubs/${id}/chat`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${tokenFor(userId)}`
        },
        body: JSON.stringify({ text })
    });
    return { status: res.status, body: await res.json() };
};

try {
    // ========================================================
    section("route: accepted post announces to members only");
    // ========================================================

    const posted = await post("author", "hello live club");
    await tick();
    check("A1 the post is accepted with the public shape",
        posted.status === 200 &&
        posted.body.success === true &&
        posted.body.message.body === "hello live club" &&
        !hasForbiddenKey(posted.body),
        JSON.stringify(posted.body));
    check("A2 still-members hear it live, author included",
        live(ownerSock).length === 1 &&
        live(authorSock).length === 1,
        JSON.stringify(ownerSock.received));
    const payload = live(ownerSock)[0].payload;
    check("A3 payload is {clubId, message} only",
        Object.keys(payload).sort().join() ===
            "clubId,message" &&
        payload.clubId === clubId,
        JSON.stringify(payload));
    check("A4 message is exactly the history shape",
        Object.keys(payload.message).sort().join() ===
            "body,createdAt,featuredBadge,id,kind,publicUid,username" &&
        payload.message.id === posted.body.message.id &&
        payload.message.username === "Author" &&
        payload.message.body === "hello live club" &&
        payload.message.kind === "message" &&
        !hasForbiddenKey(payload),
        JSON.stringify(payload));
    const history = await clubs.listChat(clubId, "owner");
    check("A5 the announced message equals the history row",
        JSON.stringify(payload.message) ===
            JSON.stringify(history.messages.at(-1)),
        JSON.stringify(history.messages.at(-1)));
    check("B1 a viewer who blocked the author hears NOTHING",
        live(blockerSock).length === 0);
    check("B2 a departed member hears NOTHING",
        live(staleSock).length === 0 &&
        staleSock.rooms.has(notifier.clubChatRoom(clubId)));
    check("B3 a non-member and a rival member hear NOTHING",
        live(outsiderSock).length === 0 &&
        live(rivalSock).length === 0 &&
        outsiderSock.rooms.size === 0);

    // The block is per author: the blocker's own line and
    // the owner's line still reach the blocker.
    await post("owner", "owner line");
    await tick();
    check("B4 the blocker hears an author they did not block",
        live(blockerSock).length === 1 &&
        live(blockerSock)[0].payload.message.body ===
            "owner line");

    // ========================================================
    section("refused posts announce nothing");
    // ========================================================

    const before = allSocks.map((s) => live(s).length);
    const refused = await post("outsider", "let me in");
    const invalid = await post("author", 42);
    await tick();
    check("C1 a non-member post is refused, nothing announced",
        refused.status === 400 &&
        allSocks.every((s, i) => live(s).length === before[i]),
        JSON.stringify(refused.body));
    check("C2 an invalid post is refused, nothing announced",
        invalid.status === 400 &&
        allSocks.every((s, i) => live(s).length === before[i]),
        JSON.stringify(invalid.body));

    // ========================================================
    section("allowlist + fail-closed");
    // ========================================================

    // Even a caller handing in extra fields cannot leak
    // them: the notifier rebuilds the message.
    const sent = notifier.announceClubMessage(clubId, {
        id: "club-x-99",
        username: "Author",
        body: "allowlisted",
        kind: "message",
        createdAt: "2026-12-19T00:00:00.000Z",
        featuredBadge: null,
        userId: "author",
        authorUserId: "author",
        hiddenPoint: 999,
        balance: 123,
        secret: "nope"
    }, { authorUserId: "author" });
    await tick();
    const last = live(ownerSock).at(-1).payload;
    check("C3 extra caller fields are stripped at emit",
        sent === true &&
        Object.keys(last.message).sort().join() ===
            "body,createdAt,featuredBadge,id,kind,publicUid,username" &&
        !hasForbiddenKey(last) &&
        live(blockerSock).every(
            (r) => r.payload.message.id !== "club-x-99"),
        JSON.stringify(last));

    const counts = () => allSocks.map((s) => live(s).length);
    const msg = {
        id: "club-x-100", username: "Author",
        body: "fail closed", kind: "message",
        createdAt: null, featuredBadge: null
    };

    // No membership check: nothing, even though the room
    // was gated at join (a departed member may sit in it).
    notifier.reset();
    notifier.bind(fakeIo);
    notifier.setViewerBlockCheck(async () => false);
    let snap = counts();
    check("C4 no membership check emits nothing",
        notifier.announceClubMessage(clubId, msg,
            { authorUserId: "author" }) === false);
    await tick();
    check("C4b and no socket received it",
        counts().join() === snap.join());

    // Membership but no block check, with an author:
    // nothing - a blocking viewer must never hear it.
    notifier.reset();
    notifier.bind(fakeIo);
    notifier.setMembershipCheck((c, u) =>
        clubs.canUseClubChat(c, u));
    snap = counts();
    check("C5 no block check (author known) emits nothing",
        notifier.announceClubMessage(clubId, msg,
            { authorUserId: "author" }) === false);
    await tick();
    check("C5b and no socket received it",
        counts().join() === snap.join());

    // A membership check that throws for one viewer skips
    // that socket only; the rest of the room still hears.
    notifier.setViewerBlockCheck(async (viewer, author) =>
        blockedPairs.has(`${viewer}>${author}`));
    notifier.setMembershipCheck(async (c, u) => {
        if (u === "owner") throw new Error("boom");
        return clubs.canUseClubChat(c, u);
    });
    snap = counts();
    notifier.announceClubMessage(clubId,
        { ...msg, id: "club-x-101" },
        { authorUserId: "author" });
    await tick();
    check("C6 a throwing membership check skips that socket",
        live(ownerSock).length === snap[0] &&
        live(authorSock).length === snap[1] + 1 &&
        live(blockerSock).length === snap[2]);

    // Same for a throwing block check.
    notifier.setMembershipCheck((c, u) =>
        clubs.canUseClubChat(c, u));
    notifier.setViewerBlockCheck(async (viewer) => {
        if (viewer === "owner") throw new Error("boom");
        return false;
    });
    snap = counts();
    notifier.announceClubMessage(clubId,
        { ...msg, id: "club-x-102" },
        { authorUserId: "author" });
    await tick();
    check("C7 a throwing block check skips that socket",
        live(ownerSock).length === snap[0] &&
        live(authorSock).length === snap[1] + 1);

    notifier.reset();
    check("C8 unbound / malformed is a silent no-op",
        notifier.isBound() === false &&
        notifier.announceClubMessage(clubId, msg,
            { authorUserId: "author" }) === false &&
        notifier.announceClubMessage("", msg) === false &&
        notifier.announceClubMessage(clubId, null) === false &&
        notifier.announceClubMessage(clubId,
            { body: "no id" }) === false);
} finally {
    notifier.reset();
    await new Promise((resolve) => server.close(resolve));
}

// ============================================================
section("source: wiring, clients, no migration");
// ============================================================

{
    const serverJs = read("server/server.js");
    const clubsRoutes = read("server/routes/clubs.routes.js");
    const clubNotifier = read("server/net/clubChatNotifier.js");
    const clubsView = read("src/game3d/ui/ClubsView.js");
    const drawer = read("src/game3d/ui/ChatDrawer.js");
    const drawerTabs = read("src/game3d/ui/ChatDrawerTabs.js");

    check("S1 server.js wires membership + the Global " +
        "block predicate into the club notifier",
        serverJs.includes("bindClubChatNotifier(io)") &&
        serverJs.includes("setClubChatMembershipCheck") &&
        serverJs.includes("setClubChatBlockCheck") &&
        serverJs.includes(
            "chatService.isBlocked(viewerId, authorId)"));
    check("S2 the post route announces with the token " +
        "subject as the internal author id",
        clubsRoutes.includes("announceClubMessage(") &&
        clubsRoutes.includes(
            "{ authorUserId: req.userId }"));
    check("S3 the notifier emits clubChat:message",
        clubNotifier.includes('"clubChat:message"'));
    // Re-baselined 2026-12-22 (Step 279): Step 277 split the
    // drawer tabs behind the eager ChatDrawer shell, moving the
    // clubChat:message listener verbatim to ChatDrawerTabs.js.
    // S4 now pins the listener there; the no-innerHTML guard is
    // kept on all three files (strengthened, not loosened).
    check("S4 both clients listen, text only",
        clubsView.includes('"clubChat:message"') &&
        drawerTabs.includes('"clubChat:message"') &&
        !clubsView.includes("innerHTML") &&
        !drawer.includes("innerHTML") &&
        !drawerTabs.includes("innerHTML"));
    check("S5 no new migration was added for this",
        !fs.readdirSync(path.join(REPO_ROOT,
            "database/migrations"))
            .some((name) => /club.*live|live.*club/i
                .test(name)));
}

console.log(
    `\nCLUB CHAT LIVE MESSAGE: ${passed} passed, ` +
    `${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
