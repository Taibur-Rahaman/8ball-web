// ============================================================
// NOTIFICATION PRODUCERS + DEEP LINKS + LOBBY BADGE
// (Wave 13, 2026-12-15)
// ============================================================
//
// Until Wave 13 notifications were produced only by challenge
// events and the turn hook, carried no deep-link target, and
// the lobby showed no unread badge (functional audit,
// Notifications row). This suite proves the completion:
//
//   A  pure: the five new kinds, wording (no figure, no
//      promised benefit), deepLinkFor, dedupe keys, the
//      client labels / link derivation / badge text, and
//      migration 072's shape
//   B  memory service: create -> list -> unreadCount (the
//      badge source) -> deepLink in the payload -> dedupe
//   C  friend producer: request notifies the addressee once,
//      a repeat ask does not re-notify, accept notifies the
//      requester once, live announcement to the right room
//   D  club producer over HTTP: throwing a club challenge
//      notifies every member of the challenged club, never
//      the thrower; a refused re-throw notifies nobody
//   E  season producer: rollover pay notifies once, the
//      already-paid re-run does not re-notify, announced
//   F  affiliate producer: first_match notifies the referrer
//      with the STARRED name, once ever; other kinds do not;
//      a notification fault never fails the tracking insert
//   G  client: tapping a row marks it read and follows its
//      deep link; the lobby badge shows/hides from the
//      server's unreadCount
//
// No database: producers run against fakes/memory stores that
// model the exact query shapes, the same way the memory
// notification store models migration 054. The Postgres
// claims (072 CHECKs, dedupe index) are the migration file's
// shape asserted in A, to be exercised on the disposable DB
// at merge like every other migration.
//
// Run: node server/tests/NotificationProducersTest.js

process.env.ACCESS_TOKEN_SECRET ||= "test-dummy-secret-123";
process.env.REFRESH_TOKEN_SECRET ||= "test-dummy-refresh-123";

// 2026-12-15 (Wave 13 merge): NotificationService now
// imports the application pool (producer default store),
// so this suite severs it first; injected fakes/memory only.
import "./support/severApplicationDatabase.js";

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

const ANN = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";
const CAT = "33333333-3333-4333-8333-333333333333";

const {
    default: NotificationService,
    MemoryNotificationStore,
    NOTIFICATION_KINDS,
    DEEP_LINK_VIEWS,
    deepLinkFor,
    textFor,
    friendRequestDedupeKey,
    friendAcceptedDedupeKey,
    clubChallengeDedupeKey,
    seasonRewardDedupeKey,
    affiliateFirstMatchDedupeKey
} = await import("../services/NotificationService.js");

const notifier = await import("../net/notificationNotifier.js");

// Live announcements captured instead of emitted.
const announced = [];
notifier.bind({
    to(room) {
        return {
            emit(event, payload) {
                announced.push({ room, event, payload });
            }
        };
    }
});

function memoryService(names = {}) {
    const store = new MemoryNotificationStore();
    for (const [id, name] of Object.entries(names)) {
        store.seedName(id, name);
    }
    return new NotificationService({ store });
}

// ============================================================
section("A. pure kinds, wording, deep links, migration");
// ============================================================

{
    const kinds = Object.values(NOTIFICATION_KINDS);
    check("A1 nine kinds, the five Wave 13 producers included",
        kinds.length === 9 &&
        ["FRIEND_REQUEST", "FRIEND_ACCEPTED", "CLUB_CHALLENGE",
            "SEASON_REWARD", "AFFILIATE_FIRST_MATCH"]
            .every((k) => kinds.includes(k)),
        kinds.join(","));

    check("A2 deepLinkFor fixes the view per kind",
        deepLinkFor("FRIEND_REQUEST", { targetId: ANN }).view ===
            "friends" &&
        deepLinkFor("FRIEND_ACCEPTED", { targetId: ANN }).id ===
            ANN &&
        deepLinkFor("CLUB_CHALLENGE", { targetId: "cc-1" }).view ===
            "clubs" &&
        deepLinkFor("SEASON_REWARD", { targetId: "2026-12" }).view ===
            "seasons" &&
        deepLinkFor("AFFILIATE_FIRST_MATCH",
            { targetId: BOB }).view === "affiliate" &&
        deepLinkFor("CHALLENGE_JOINED",
            { challengeId: "ch-1" }).view === "challenges" &&
        deepLinkFor("YOUR_TURN", { matchId: "m-1" }).view ===
            "lobby" &&
        deepLinkFor("PROMOTION", {}) === null);

    check("A3 every deep-link view is a real lobby destination",
        DEEP_LINK_VIEWS.every((v) =>
            ["challenges", "friends", "clubs", "seasons",
                "affiliate", "lobby"].includes(v)));

    const friend = textFor("FRIEND_REQUEST", { actorName: "Ann" });
    const club = textFor("CLUB_CHALLENGE",
        { clubName: "Dhaka Kings" });
    const season = textFor("SEASON_REWARD",
        { seasonId: "2026-12", tier: "GOLD" });
    const affiliate = textFor("AFFILIATE_FIRST_MATCH",
        { actorName: "Rah***s42" });
    check("A4 wording names the event, never a figure/benefit",
        friend.body.includes("Ann") &&
        club.body.includes("Dhaka Kings") &&
        season.body.includes("2026-12") &&
        !/\d{3,}|coin|usdt|reward of|earn|bonus/i
            .test(season.body.replace("2026-12", "")) &&
        affiliate.body.includes("Rah***s42") &&
        !/earn|bonus|reward|coin|usdt/i.test(affiliate.body),
        JSON.stringify({ friend, club, season, affiliate }));

    check("A5 dedupe keys are per event subject",
        friendRequestDedupeKey("f-1") ===
            "friendship:f-1:requested" &&
        friendAcceptedDedupeKey("f-1") ===
            "friendship:f-1:accepted" &&
        clubChallengeDedupeKey("cc-1") ===
            "club-challenge:cc-1:thrown" &&
        seasonRewardDedupeKey("2026-12") ===
            "season:2026-12:reward" &&
        affiliateFirstMatchDedupeKey(BOB) ===
            `affiliate:${BOB}:first-match`);

    const migration = read(
        "database/migrations/072_notification_producers_" +
        "deep_links.sql");
    check("A6 migration 072 widens kinds + adds target columns",
        ["FRIEND_REQUEST", "FRIEND_ACCEPTED", "CLUB_CHALLENGE",
            "SEASON_REWARD", "AFFILIATE_FIRST_MATCH",
            "target_view", "target_id",
            "notifications_target_view_check"]
            .every((x) => migration.includes(x)) &&
        migration.includes("UPDATE notifications"));

    const { kindLabel, deepLinkForNotification } = await import(
        "../../src/game3d/ui/NotificationsView.js");
    const { notificationBadgeText } = await import(
        "../../src/game3d/ui/LobbyView.js");
    check("A7 client labels + badge text",
        kindLabel("FRIEND_REQUEST") === "FRIEND REQUEST" &&
        kindLabel("CLUB_CHALLENGE") === "CLUB CHALLENGE" &&
        kindLabel("SEASON_REWARD") === "SEASON REWARD" &&
        kindLabel("AFFILIATE_FIRST_MATCH") ===
            "INVITE MILESTONE" &&
        notificationBadgeText(0) === "" &&
        notificationBadgeText(3) === "3" &&
        notificationBadgeText(150) === "99+" &&
        notificationBadgeText(null) === "");
    check("A8 client link: server link wins, allowlist holds, " +
        "legacy rows derive",
        deepLinkForNotification({
            kind: "FRIEND_REQUEST",
            deepLink: { view: "friends", id: ANN }
        }).id === ANN &&
        deepLinkForNotification({
            kind: "FRIEND_REQUEST",
            deepLink: { view: "wallet", id: "x" }
        }).view === "friends" &&
        deepLinkForNotification({
            kind: "CHALLENGE_JOINED", challengeId: "ch-9"
        }).view === "challenges" &&
        deepLinkForNotification({ kind: "PROMOTION" }) === null);
}

// ============================================================
section("B. memory service producer -> list -> badge count");
// ============================================================

{
    const service = memoryService({ [ANN]: "Ann" });

    const created = await service.create({
        userId: BOB,
        kind: "FRIEND_REQUEST",
        actorId: ANN,
        targetId: ANN,
        dedupeKey: friendRequestDedupeKey("f-1")
    });
    check("B1 create carries the deep link in the payload",
        created.ok && created.created &&
        created.notification.deepLink.view === "friends" &&
        created.notification.deepLink.id === ANN &&
        created.notification.body.includes("Ann"),
        JSON.stringify(created.notification));

    const again = await service.create({
        userId: BOB,
        kind: "FRIEND_REQUEST",
        actorId: ANN,
        targetId: ANN,
        dedupeKey: friendRequestDedupeKey("f-1")
    });
    check("B2 the same event dedupes to no second row",
        again.ok && again.created === false);

    const list = await service.list(BOB);
    check("B3 list unreadCount is the badge source",
        list.ok && list.unreadCount === 1 &&
        list.notifications.length === 1 &&
        list.notifications[0].deepLink.view === "friends");

    await service.markRead(BOB, list.notifications[0].id);
    const after = await service.list(BOB);
    check("B4 marking read clears the badge count",
        after.unreadCount === 0);

    const other = await service.list(CAT);
    check("B5 only the recipient lists it",
        other.notifications.length === 0 &&
        other.unreadCount === 0);
}

// ============================================================
section("C. friend request / accept producer");
// ============================================================

{
    const { default: FriendshipService } = await import(
        "../services/FriendshipService.js");

    // Fake friendships DB modelling the exact query shapes
    // request()/accept() issue.
    const users = new Map([
        ["ann", { id: ANN, username: "ann", avatar: null,
            level: 1, exp: 0, rating: 1000, wins: 0, losses: 0,
            matches_played: 0, current_streak: 0,
            best_streak: 0, total_winnings: 0,
            highest_stake: 0, created_at: new Date(),
            featured_badge: null }],
        ["bob", { id: BOB, username: "bob", avatar: null,
            level: 1, exp: 0, rating: 1000, wins: 0, losses: 0,
            matches_played: 0, current_streak: 0,
            best_streak: 0, total_winnings: 0,
            highest_stake: 0, created_at: new Date(),
            featured_badge: null }]
    ]);
    let pair = null; // {id, requester_id, addressee_id, status}
    const db = {
        async query(sql, params = []) {
            const q = sql.replace(/\s+/g, " ");
            if (q.includes("FROM users u")) {
                const row = users.get(
                    String(params[0]).toLowerCase());
                return { rows: row ? [row] : [] };
            }
            if (q.includes("DELETE FROM friendship_dismissals")) {
                return { rows: [] };
            }
            if (q.includes("UPDATE friendships")) {
                // _acceptFrom: requester=$2, addressee=$1
                if (pair && pair.status === "PENDING" &&
                    pair.requester_id === params[1] &&
                    pair.addressee_id === params[0]) {
                    pair.status = "ACCEPTED";
                    return { rows: [{ id: pair.id }] };
                }
                return { rows: [] };
            }
            if (q.includes("SELECT status, requester_id")) {
                return { rows: pair
                    ? [{ status: pair.status,
                        requester_id: pair.requester_id }]
                    : [] };
            }
            if (q.includes("COUNT(*) FILTER")) {
                return { rows: [{ friends: 0, pending_out: 0 }] };
            }
            if (q.includes("INSERT INTO friendships")) {
                if (pair) return { rows: [] };
                pair = { id: "friendship-1",
                    requester_id: params[0],
                    addressee_id: params[1], status: "PENDING" };
                return { rows: [{ id: pair.id }] };
            }
            if (q.includes("COUNT(*) AS n FROM friendships")) {
                return { rows: [{ n: 0 }] };
            }
            throw new Error("unexpected query: " + q.slice(0, 80));
        }
    };

    const notifications = memoryService(
        { [ANN]: "ann", [BOB]: "bob" });
    announced.length = 0;

    const asked = await FriendshipService.request(
        db, ANN, "bob", { notifications });
    const bobList = await notifications.list(BOB);
    check("C1 a new request notifies the addressee once",
        asked.ok && asked.status === "REQUESTED" &&
        bobList.unreadCount === 1 &&
        bobList.notifications[0].kind === "FRIEND_REQUEST" &&
        bobList.notifications[0].deepLink.view === "friends" &&
        bobList.notifications[0].deepLink.id === ANN &&
        announced.some((a) => a.room === `user:${BOB}` &&
            a.event === "notification:new"),
        JSON.stringify(bobList));

    const askedAgain = await FriendshipService.request(
        db, ANN, "bob", { notifications });
    check("C2 a repeat ask does not re-notify",
        askedAgain.ok && askedAgain.status === "REQUESTED" &&
        (await notifications.list(BOB)).unreadCount === 1);

    const accepted = await FriendshipService.accept(
        db, BOB, ANN, { notifications });
    const annList = await notifications.list(ANN);
    check("C3 accept notifies the requester once",
        accepted.ok && accepted.status === "FRIENDS" &&
        annList.unreadCount === 1 &&
        annList.notifications[0].kind === "FRIEND_ACCEPTED" &&
        annList.notifications[0].deepLink.view === "friends" &&
        announced.some((a) => a.room === `user:${ANN}`),
        JSON.stringify(annList));

    const acceptedAgain = await FriendshipService.accept(
        db, BOB, ANN, { notifications });
    check("C4 a second accept is refused and notifies nobody",
        !acceptedAgain.ok &&
        (await notifications.list(ANN)).unreadCount === 1);

    // A notification failure never fails the friend operation.
    pair = null;
    const broken = {
        async create() { throw new Error("store down"); }
    };
    const askedBroken = await FriendshipService.request(
        db, BOB, "ann", { notifications: broken });
    check("C5 notification failure leaves the request standing",
        askedBroken.ok && askedBroken.status === "REQUESTED");
}

// ============================================================
section("D. club challenge producer over HTTP");
// ============================================================

{
    const express = (await import("express")).default;
    const jwt = (await import("jsonwebtoken")).default;
    const { default: ClubService } = await import(
        "../services/ClubService.js");
    const { createClubsRouter } = await import(
        "../routes/clubs.routes.js");

    const clubs = new ClubService({
        getAccount: async (userId) => ({
            username: userId, created_at: new Date(),
            matches_played: 10
        })
    });
    const kings = clubs.createClub(
        { ownerId: "u1", name: "Dhaka Kings" }).club;
    const sharks = clubs.createClub(
        { ownerId: "u2", name: "River Sharks" }).club;
    clubs.joinClub(sharks.id, "u3");

    const notifications = memoryService();
    announced.length = 0;

    const app = express();
    app.use(express.json());
    app.use("/api/clubs",
        createClubsRouter({ clubs, notifications }));
    const server = app.listen(0);
    try {
        const base = `http://127.0.0.1:${server.address().port}`;
        const token = jwt.sign(
            { sub: "u1", username: "u1" },
            process.env.ACCESS_TOKEN_SECRET,
            { expiresIn: "5m", issuer: "8ball-platform" });
        const throwIt = () => fetch(
            `${base}/api/clubs/${kings.id}/challenge`, {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    toClubId: sharks.id, format: "duel"
                })
            }).then(async (r) => ({
                status: r.status, body: await r.json()
            }));

        const thrown = await throwIt();
        const u2 = await notifications.list("u2");
        const u3 = await notifications.list("u3");
        const u1 = await notifications.list("u1");
        check("D1 every challenged-club member is notified",
            thrown.status === 200 && thrown.body.success &&
            u2.unreadCount === 1 && u3.unreadCount === 1 &&
            u2.notifications[0].kind === "CLUB_CHALLENGE" &&
            u2.notifications[0].body.includes("Dhaka Kings") &&
            u2.notifications[0].deepLink.view === "clubs" &&
            u2.notifications[0].deepLink.id ===
                thrown.body.challenge.id,
            JSON.stringify({ thrown, u2 }));
        check("D2 the thrower is not notified of their own throw",
            u1.unreadCount === 0 &&
            announced.filter((a) => a.room === "user:u2" ||
                a.room === "user:u3").length === 2);

        const rethrown = await throwIt();
        check("D3 a refused re-throw notifies nobody again",
            rethrown.body.success === false &&
            (await notifications.list("u2")).unreadCount === 1);
    } finally {
        server.close();
    }
}

// ============================================================
section("E. season reward producer");
// ============================================================

{
    const { runSeasonRollover } = await import(
        "../jobs/SeasonRolloverJob.js");

    let paidRow = false;
    const db = {
        async query(sql) {
            const q = sql.replace(/\s+/g, " ");
            if (q.includes("SELECT id, rating FROM users")) {
                return { rows: [{ id: ANN, rating: 1500 }] };
            }
            if (q.includes("FROM coin_transactions")) {
                return { rows: paidRow ? [{ "?column?": 1 }] : [] };
            }
            return { rows: [] };
        }
    };
    const notifications = memoryService();
    announced.length = 0;
    const options = {
        seasonId: "2026-12",
        now: Date.UTC(2027, 0, 2),
        coins: { async grant() { paidRow = true;
            return { ok: true }; } },
        grantSeasonSkin: async () => ({ ok: true }),
        notifications
    };

    const run1 = await runSeasonRollover(db, options);
    const list1 = await notifications.list(ANN);
    check("E1 paying a finisher notifies them once",
        run1.ok && run1.paid === 1 &&
        list1.unreadCount === 1 &&
        list1.notifications[0].kind === "SEASON_REWARD" &&
        list1.notifications[0].deepLink.view === "seasons" &&
        list1.notifications[0].deepLink.id === "2026-12" &&
        announced.some((a) => a.room === `user:${ANN}`),
        JSON.stringify({ run1: run1.paid, list1 }));

    const run2 = await runSeasonRollover(db, options);
    check("E2 the already-paid re-run does not re-notify",
        run2.ok && run2.alreadyPaid === 1 &&
        (await notifications.list(ANN)).unreadCount === 1);
}

// ============================================================
section("F. affiliate first-match producer");
// ============================================================

{
    const { default: AffiliateService } = await import(
        "../services/AffiliateService.js");

    function affiliateDb({ failNotification = false } = {}) {
        const state = { events: 0, notifications: [],
            rollbacks: 0 };
        const db = {
            state,
            async query(sql, params = []) {
                const q = sql.replace(/\s+/g, " ");
                if (q.startsWith("SAVEPOINT") ||
                    q.startsWith("RELEASE")) {
                    return { rows: [] };
                }
                if (q.startsWith("ROLLBACK TO")) {
                    state.rollbacks += 1;
                    return { rows: [] };
                }
                if (q.includes("FROM referrals")) {
                    return { rows: [{ referrer_user_id: ANN }] };
                }
                if (q.includes("INSERT INTO affiliate_events")) {
                    state.events += 1;
                    return { rows: state.events === 1
                        ? [{ id: "evt-1" }] : [] };
                }
                if (q.includes("SELECT username FROM users")) {
                    return { rows: [{ username: "RahimRocks42" }] };
                }
                if (q.includes("INSERT INTO notifications")) {
                    if (failNotification) {
                        throw new Error("072 not applied");
                    }
                    state.notifications.push(params);
                    return { rows: [{
                        id: "notif-1", user_id: params[0],
                        kind: params[1], title: params[2],
                        body: params[3], challenge_id: params[4],
                        match_id: params[5], dedupe_key: params[6],
                        target_view: params[7],
                        target_id: params[8], read_at: null,
                        created_at: new Date().toISOString()
                    }] };
                }
                throw new Error("unexpected query: " +
                    q.slice(0, 80));
            }
        };
        return db;
    }

    const db = affiliateDb();
    const first = await AffiliateService.recordAffiliateEvent(
        db, { referredUserId: BOB, kind: "first_match",
            referenceId: "m-1" });
    const params = db.state.notifications[0] || [];
    check("F1 first_match notifies the referrer, name starred",
        first === true && db.state.notifications.length === 1 &&
        params[0] === ANN &&
        params[1] === "AFFILIATE_FIRST_MATCH" &&
        params[3].includes("Rah***") &&
        !params[3].includes("RahimRocks42") &&
        params[7] === "affiliate" && params[8] === BOB,
        JSON.stringify(params));

    const second = await AffiliateService.recordAffiliateEvent(
        db, { referredUserId: BOB, kind: "first_match",
            referenceId: "m-2" });
    check("F2 a second first_match records and notifies nothing",
        second === false && db.state.notifications.length === 1);

    const dbWager = affiliateDb();
    await AffiliateService.recordAffiliateEvent(
        dbWager, { referredUserId: BOB, kind: "wager",
            amountUnits: 100, referenceId: "m-1" });
    check("F3 other affiliate kinds do not notify",
        dbWager.state.notifications.length === 0);

    const dbFail = affiliateDb({ failNotification: true });
    const survived = await AffiliateService.recordAffiliateEvent(
        dbFail, { referredUserId: BOB, kind: "first_match",
            referenceId: "m-1" });
    check("F4 a notification fault never fails the tracking row",
        survived === true && dbFail.state.rollbacks >= 1);
}

// ============================================================
section("G. client deep-link tap + lobby badge");
// ============================================================

{
    const { default: NotificationsView } = await import(
        "../../src/game3d/ui/NotificationsView.js");
    const { default: LobbyView } = await import(
        "../../src/game3d/ui/LobbyView.js");
    const { makeDocument, findByClass } = await import(
        "../../src/game3d/ui/tests/ProgressionUiTestSupport.js");

    const row = {
        id: "00000000-0000-4000-8000-0000000000aa",
        kind: "CLUB_CHALLENGE",
        title: "Club challenge",
        body: "Dhaka Kings challenged your club.",
        challengeId: null,
        matchId: null,
        deepLink: { view: "clubs", id: "cc-1" },
        readAt: null,
        createdAt: new Date().toISOString()
    };
    const readCalls = [];
    const navigated = [];
    const counts = [];
    const view = new NotificationsView({
        notificationClient: {
            async list() {
                return { ok: true, notifications: [{ ...row }],
                    unreadCount: 1 };
            },
            async markRead(id) {
                readCalls.push(id);
                return { ok: true, notification: {
                    id, readAt: new Date().toISOString() } };
            },
            async markAllRead() {
                return { ok: true, marked: 0 };
            }
        },
        onBack: () => {},
        onNavigate: (link) => navigated.push(link),
        document: makeDocument()
    });
    view.onUnreadCount = (n) => counts.push(n);
    await view.refresh();

    const item = findByClass(view.element,
        "p3d-notifications__item")[0];
    check("G1 the list reports its unread count for the badge",
        Boolean(item) && counts.includes(1),
        JSON.stringify(counts));

    item.click();
    await new Promise((r) => setTimeout(r, 0));
    check("G2 tapping a row marks it read and follows the link",
        readCalls.includes(row.id) &&
        navigated.length === 1 &&
        navigated[0].view === "clubs" &&
        navigated[0].id === "cc-1",
        JSON.stringify({ readCalls, navigated }));

    const lobby = new LobbyView({
        notificationsClient: {
            async list() {
                return { ok: true, notifications: [],
                    unreadCount: 4 };
            }
        },
        document: makeDocument()
    });
    check("G3 the lobby badge starts hidden",
        lobby.notificationBadgeEl &&
        lobby.notificationBadgeEl.textContent === "" &&
        lobby.notificationBadgeEl.className
            .includes("p3d-lobby__nav-badge--hidden"));

    const refreshed = await lobby.refreshNotificationUnread();
    check("G4 the badge shows the server unreadCount",
        refreshed === 4 &&
        lobby.notificationBadgeEl.textContent === "4" &&
        !lobby.notificationBadgeEl.className
            .includes("--hidden"));

    lobby.setNotificationUnread(0);
    check("G5 zero unread hides the badge again",
        lobby.notificationBadgeEl.textContent === "" &&
        lobby.notificationBadgeEl.className
            .includes("p3d-lobby__nav-badge--hidden"));
}

notifier.reset();

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
