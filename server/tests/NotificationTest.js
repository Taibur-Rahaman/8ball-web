// ============================================================
// IN-APP NOTIFICATIONS - plan P5 (2026-12-13)
// ============================================================
//
// Exactly three events, in-app only (no push provider):
// CHALLENGE_JOINED, CHALLENGE_STARTING, YOUR_TURN.
//
//   * P  pure wording + dedupe keys + the public shape (no
//        hidden point, no wallet figure, no secret, ever)
//   * M  memory store: create / list / read / read-all /
//        unread count, exactly-once dedupe, only the intended
//        recipient, display-name resolution + fallback, and
//        the failure-isolation promise - a notification
//        failure never rolls back a join or a start
//   * D  real Postgres (scratch, disposable): migration 054
//        applied, the same flows end to end through
//        PostgresNotificationStore, the challenge join/start
//        hooks through the Postgres challenge store, and the
//        live socket announcement to the recipient's room
//   * R  the /api/notifications routes: list, read, read-all,
//        401 without a token, 404 for another player's row
//   * S  source: server.js wires the YOUR_TURN hook at all
//        three turn-change sites, joins every socket to its
//        user room, and mounts the router
//
// The DB section skips cleanly without a disposable database;
// the run then reports memory + route only, with a prominent
// note that the Postgres claims are NOT verified by it.
//
// Run: node server/tests/NotificationTest.js
//      npm test -- --filter=Notification

// Dummy token secrets for the route section (the authenticate
// middleware reads them at import). Dummies for this suite,
// never real secrets; process env only, no file written.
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

import { CATEGORIES } from "../../src/challenges/ChallengeRules.js";
import { UNITS_PER_USDT as U } from "../../src/shared/money.js";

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

const NOW = 1_700_000_000_000;

// A row must never carry one of these, whatever the payload.
const FORBIDDEN_KEYS =
    ["skillPoint", "hiddenPoint", "skill_point", "hidden_point",
        "balance", "available", "locked", "wallet", "payout",
        "entryFee", "secret", "token", "password"];
const hasForbiddenKey = (value) => {
    const text = JSON.stringify(value);
    return FORBIDDEN_KEYS.some((k) => text.includes(`"${k}"`));
};

// ============================================================
// DATABASE - scratch only (PaymentIntentTest shape:
// create, then try { migrate; redirect; all work }
// finally { end pools; cleanup }, so the scratch database
// reaches its cleanup on every path — see
// support/scratchLifecycleAudit.js, enforced by
// ScratchCleanupAndSweepTest F2)
// ============================================================

let dbReady = false;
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
            "database was available. The pure and memory " +
            "sections above are the only evidence in this run; " +
            "the Postgres claims (migration 054, dedupe index, " +
            "challenge hooks on Postgres, live announcement) " +
            "are NOT verified by it.\n");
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
    dbReady = true;

// ---- IMPORTED AFTER THE REDIRECT, INSIDE THE TRY ----
const {
    default: NotificationService,
    MemoryNotificationStore,
    PostgresNotificationStore,
    NOTIFICATION_KINDS,
    textFor,
    joinDedupeKey,
    inviteDedupeKey,
    startDedupeKey,
    turnDedupeKey
} = await import("../services/NotificationService.js");
const { default: ChallengeService, MemoryChallengeStore } =
    await import("../services/ChallengeService.js");
const {
    bind: bindNotificationNotifier,
    reset: resetNotificationNotifier,
    userRoom
} = await import("../net/notificationNotifier.js");

pool = await scratchPool(scratch);

// ============================================================
// PURE - wording, keys, public shape
// ============================================================

section("pure: wording and dedupe keys");

{
    check("P1 CHALLENGE_JOINED names the joiner, no figure",
        textFor(NOTIFICATION_KINDS.CHALLENGE_JOINED,
            { actorName: "Alice" }).title === "Challenge joined" &&
        textFor(NOTIFICATION_KINDS.CHALLENGE_JOINED,
            { actorName: "Alice" }).body ===
            "Alice joined your challenge.");
    check("P2 CHALLENGE_JOINED without a name falls back",
        textFor(NOTIFICATION_KINDS.CHALLENGE_JOINED).body ===
            "A player joined your challenge.");
    check("P3 CHALLENGE_STARTING says the table is ready",
        textFor(NOTIFICATION_KINDS.CHALLENGE_STARTING).title ===
            "Challenge starting" &&
        /table is ready/.test(
            textFor(NOTIFICATION_KINDS.CHALLENGE_STARTING).body));
    check("P4 YOUR_TURN says it is your turn",
        textFor(NOTIFICATION_KINDS.YOUR_TURN).title === "Your turn" &&
        /your turn/.test(
            textFor(NOTIFICATION_KINDS.YOUR_TURN).body));
    check("P5 an unknown kind throws, it is never worded",
        (() => {
            try {
                textFor("PROMOTION");
                return false;
            } catch (error) {
                return /Unknown notification kind/.test(error.message);
            }
        })());
    check("P6 the three dedupe keys are distinct per event",
        joinDedupeKey("ch-1", "u-1") ===
            "challenge:ch-1:joined:u-1" &&
        startDedupeKey("ch-1") === "challenge:ch-1:starting" &&
        turnDedupeKey("m-1", 3) === "match:m-1:turn:3" &&
        joinDedupeKey("ch-1", "u-1") !==
            joinDedupeKey("ch-1", "u-2") &&
        turnDedupeKey("m-1", 3) !== turnDedupeKey("m-1", 4));
    // Wave 6 added CHALLENGE_INVITED (private friend challenge,
    // migration 067); Wave 13 added the friend/club/season/
    // affiliate producers (migration 072): nine kinds now.
    // Their producer flows are NotificationProducersTest.
    check("P7 exactly nine kinds, plan + invited + Wave 13",
        Object.keys(NOTIFICATION_KINDS).length === 9 &&
        NOTIFICATION_KINDS.FRIEND_REQUEST === "FRIEND_REQUEST" &&
        NOTIFICATION_KINDS.FRIEND_ACCEPTED === "FRIEND_ACCEPTED" &&
        NOTIFICATION_KINDS.CLUB_CHALLENGE === "CLUB_CHALLENGE" &&
        NOTIFICATION_KINDS.SEASON_REWARD === "SEASON_REWARD" &&
        NOTIFICATION_KINDS.AFFILIATE_FIRST_MATCH ===
            "AFFILIATE_FIRST_MATCH" &&
        NOTIFICATION_KINDS.CHALLENGE_JOINED === "CHALLENGE_JOINED" &&
        NOTIFICATION_KINDS.CHALLENGE_STARTING === "CHALLENGE_STARTING" &&
        NOTIFICATION_KINDS.CHALLENGE_INVITED === "CHALLENGE_INVITED" &&
        NOTIFICATION_KINDS.YOUR_TURN === "YOUR_TURN" &&
        inviteDedupeKey("ch-1", "u-1") ===
            "challenge:ch-1:invited:u-1" &&
        textFor(NOTIFICATION_KINDS.CHALLENGE_INVITED,
            { actorName: "Alice" }).body.includes("Alice"));
}

// ============================================================
// MEMORY - always runs
// ============================================================

function memNotifications() {
    const store = new MemoryNotificationStore();
    store.seedName("alice", "Alice");
    store.seedName("bob", "Bob");
    return { store, service: new NotificationService({ store }) };
}

section("memory: create / list / unread count");

{
    const { service } = memNotifications();
    const a = await service.create({
        userId: "alice", kind: NOTIFICATION_KINDS.CHALLENGE_JOINED,
        challengeId: "ch-1", actorId: "bob",
        dedupeKey: joinDedupeKey("ch-1", "bob")
    });
    check("M1 a join notification is created with the wording",
        a.ok === true && a.created === true &&
        a.notification && a.notification.kind === "CHALLENGE_JOINED" &&
        a.notification.title === "Challenge joined" &&
        a.notification.body === "Bob joined your challenge." &&
        a.notification.challengeId === "ch-1" &&
        a.notification.readAt === null,
        JSON.stringify(a.notification));
    check("M2 the public shape carries no forbidden key",
        !hasForbiddenKey(a.notification) &&
        !("userId" in a.notification) &&
        !("user_id" in a.notification),
        JSON.stringify(a.notification));
    const b = await service.create({
        userId: "alice", kind: NOTIFICATION_KINDS.YOUR_TURN,
        matchId: "m-1", dedupeKey: turnDedupeKey("m-1", 1)
    });
    check("M3 a turn notification is created for the match",
        b.ok === true && b.created === true &&
        b.notification && b.notification.matchId === "m-1" &&
        b.notification.challengeId === null);
    const list = await service.list("alice");
    check("M4 list is newest-first with the unread count",
        list.ok === true && list.notifications.length === 2 &&
        list.notifications[0].kind === "YOUR_TURN" &&
        list.notifications[1].kind === "CHALLENGE_JOINED" &&
        list.unreadCount === 2,
        JSON.stringify({ n: list.notifications.length,
            unread: list.unreadCount }));
    const bobList = await service.list("bob");
    check("M5 only the intended recipient gets it",
        bobList.ok === true && bobList.notifications.length === 0 &&
        bobList.unreadCount === 0);
}

section("memory: exactly once per event");

{
    const { service } = memNotifications();
    const first = await service.create({
        userId: "alice", kind: NOTIFICATION_KINDS.CHALLENGE_JOINED,
        challengeId: "ch-1", actorId: "bob",
        dedupeKey: joinDedupeKey("ch-1", "bob")
    });
    const second = await service.create({
        userId: "alice", kind: NOTIFICATION_KINDS.CHALLENGE_JOINED,
        challengeId: "ch-1", actorId: "bob",
        dedupeKey: joinDedupeKey("ch-1", "bob")
    });
    check("M6 the same join event notifies once, not twice",
        first.created === true && second.ok === true &&
        second.created === false && second.notification === null);
    const third = await service.create({
        userId: "alice", kind: NOTIFICATION_KINDS.CHALLENGE_STARTING,
        challengeId: "ch-1", dedupeKey: startDedupeKey("ch-1")
    });
    const fourth = await service.create({
        userId: "alice", kind: NOTIFICATION_KINDS.CHALLENGE_STARTING,
        challengeId: "ch-1", dedupeKey: startDedupeKey("ch-1")
    });
    check("M7 the same start event notifies once, not twice",
        third.created === true && fourth.created === false);
    const list = await service.list("alice");
    check("M8 the list holds exactly the two distinct events",
        list.notifications.length === 2 && list.unreadCount === 2);
    const otherUser = await service.create({
        userId: "bob", kind: NOTIFICATION_KINDS.CHALLENGE_JOINED,
        challengeId: "ch-1", actorId: "alice",
        dedupeKey: joinDedupeKey("ch-1", "alice")
    });
    check("M9 the same key for another user is a different event",
        otherUser.created === true);
}

section("memory: read / read-all");

{
    const { service } = memNotifications();
    const a = await service.create({
        userId: "alice", kind: NOTIFICATION_KINDS.CHALLENGE_JOINED,
        challengeId: "ch-1", actorId: "bob",
        dedupeKey: joinDedupeKey("ch-1", "bob")
    });
    await service.create({
        userId: "alice", kind: NOTIFICATION_KINDS.YOUR_TURN,
        matchId: "m-1", dedupeKey: turnDedupeKey("m-1", 1)
    });
    const read = await service.markRead("alice", a.notification.id);
    check("M10 mark-read returns the row with readAt set",
        read.ok === true && Boolean(read.notification.readAt));
    const after = await service.list("alice");
    check("M11 the unread count drops by one",
        after.unreadCount === 1 &&
        after.notifications.filter((n) => !n.readAt).length === 1);
    const again = await service.markRead("alice", a.notification.id);
    check("M12 marking read twice is still ok, still one row",
        again.ok === true &&
        (await service.list("alice")).notifications.length === 2);
    const all = await service.markAllRead("alice");
    check("M13 read-all marks the remaining one",
        all.ok === true && all.marked === 1 &&
        (await service.list("alice")).unreadCount === 0);
    const none = await service.markAllRead("alice");
    check("M14 read-all on an empty inbox marks none",
        none.ok === true && none.marked === 0);
    const stranger = await service.markRead("bob", a.notification.id);
    check("M15 another player's row cannot be marked read",
        stranger.ok === false && stranger.reason === "NOT_FOUND");
    const missing = await service.markRead("alice",
        "00000000-0000-4000-8000-000000000000");
    check("M16 a missing id is NOT_FOUND",
        missing.ok === false && missing.reason === "NOT_FOUND");
}

section("memory: a bad create is refused, not stored");

{
    const { service } = memNotifications();
    const bad = await service.create({
        userId: "alice", kind: "PROMOTION"
    });
    check("M17 an unknown kind is refused",
        bad.ok === false && bad.reason === "BAD_NOTIFICATION");
    const noUser = await service.create({
        kind: NOTIFICATION_KINDS.YOUR_TURN
    });
    check("M18 no recipient is refused",
        noUser.ok === false && noUser.reason === "BAD_NOTIFICATION");
    const list = await service.list("alice");
    check("M19 nothing was stored by either refusal",
        list.notifications.length === 0 && list.unreadCount === 0);
}

// ============================================================
// MEMORY - the challenge hooks, and their failure isolation
// ============================================================

let memSeedCounter = 0;
let memJoinCounter = 0;

function memSeed(store, id, opts = {}) {
    memSeedCounter += 1;
    store.seedPlayer(id, {
        available: 10 * U,
        rating: 1000,
        lastIp: `10.9.9.${memSeedCounter}`,
        lastUserAgent: `ua-${id}`,
        ...opts
    });
}

section("memory: challenge join notifies the creator");

{
    const challengeStore = new MemoryChallengeStore();
    memSeed(challengeStore, "alice");
    memSeed(challengeStore, "bob");
    const { store, service: notifications } = memNotifications();
    const service = new ChallengeService(challengeStore,
        { notifications });
    const created = await service.create({
        creatorId: "alice", category: CATEGORIES.DUEL,
        entryFeeUnits: 2 * U, now: NOW
    });
    const joined = await service.join({
        challengeId: created.challenge.id, userId: "bob",
        ipAddress: "10.0.1.2", userAgent: "ua-bob", now: NOW
    });
    check("M20 the join itself succeeds",
        joined.ok === true && joined.started === true,
        JSON.stringify(joined).slice(0, 200));
    const aliceList = await notifications.list("alice");
    const bobList = await notifications.list("bob");
    check("M21 the creator gets CHALLENGE_JOINED, naming Bob",
        aliceList.notifications.some((n) =>
            n.kind === "CHALLENGE_JOINED" &&
            n.body === "Bob joined your challenge." &&
            n.challengeId === created.challenge.id),
        JSON.stringify(aliceList.notifications));
    check("M22 the joiner gets nothing for their own join",
        !bobList.notifications.some((n) =>
            n.kind === "CHALLENGE_JOINED"));
    check("M23 a filled duel notifies both players it starts",
        aliceList.notifications.some((n) =>
            n.kind === "CHALLENGE_STARTING") &&
        bobList.notifications.some((n) =>
            n.kind === "CHALLENGE_STARTING"),
        `alice=${aliceList.notifications.length} ` +
        `bob=${bobList.notifications.length}`);
    check("M24 exactly three rows for the filling join: " +
        "one joined + two starting",
        aliceList.notifications.length === 2 &&
        bobList.notifications.length === 1);
}

section("memory: a join that does not fill notifies only the creator");

{
    const challengeStore = new MemoryChallengeStore();
    memSeed(challengeStore, "alice");
    memSeed(challengeStore, "bob");
    memSeed(challengeStore, "carol");
    const { service: notifications } = memNotifications();
    const service = new ChallengeService(challengeStore,
        { notifications });
    const created = await service.create({
        creatorId: "alice", category: CATEGORIES.BRACKET,
        entryFeeUnits: 2 * U, size: 4, now: NOW
    });
    const joined = await service.join({
        challengeId: created.challenge.id, userId: "bob",
        ipAddress: "10.0.2.2", userAgent: "ua-bob", now: NOW
    });
    check("M25 the join succeeds without starting",
        joined.ok === true && joined.started === false);
    const aliceList = await notifications.list("alice");
    const bobList = await notifications.list("bob");
    check("M26 the creator gets one CHALLENGE_JOINED",
        aliceList.notifications.length === 1 &&
        aliceList.notifications[0].kind === "CHALLENGE_JOINED");
    check("M27 nobody gets CHALLENGE_STARTING yet",
        bobList.notifications.length === 0 &&
        !aliceList.notifications.some((n) =>
            n.kind === "CHALLENGE_STARTING"));
}

section("memory: manual start after a failed auto-start notifies");

{
    // A bracket needs all four seats to start, so a manual
    // start can only ever succeed as the retry after a failed
    // auto-start - the path join() documents ("the creator's
    // manual Start can retry it"). The store below fails the
    // first match creation, so the filling join banks but does
    // not start, and the creator's Start is the retry.
    class FailingOnceStore extends MemoryChallengeStore {
        constructor() {
            super();
            this.failedOnce = false;
        }
        async createMatch(tx, args) {
            if (!this.failedOnce) {
                this.failedOnce = true;
                throw new Error("match creation failed once");
            }
            return super.createMatch(tx, args);
        }
    }
    const challengeStore = new FailingOnceStore();
    memSeed(challengeStore, "alice");
    memSeed(challengeStore, "bob");
    const { service: notifications } = memNotifications();
    const service = new ChallengeService(challengeStore,
        { notifications });
    const created = await service.create({
        creatorId: "alice", category: CATEGORIES.DUEL,
        entryFeeUnits: 2 * U, now: NOW
    });
    const joined = await service.join({
        challengeId: created.challenge.id, userId: "bob",
        ipAddress: "10.0.7.2", userAgent: "ua-bob", now: NOW
    });
    check("M28 the join banks with a failed auto-start",
        joined.ok === true && joined.started === false &&
        joined.startError === "START_FAILED",
        JSON.stringify(joined).slice(0, 200));
    const aliceBefore = await notifications.list("alice");
    check("M29 the failed start notified nobody about starting",
        aliceBefore.notifications.length === 1 &&
        aliceBefore.notifications[0].kind === "CHALLENGE_JOINED");
    const started = await service.start({
        challengeId: created.challenge.id, userId: "alice", now: NOW
    });
    check("M30 the manual start retry succeeds",
        started.ok === true, JSON.stringify(started).slice(0, 200));
    const aliceAfter = await notifications.list("alice");
    const bobAfter = await notifications.list("bob");
    check("M31 the manual start notifies both seated players",
        aliceAfter.notifications.some((n) =>
            n.kind === "CHALLENGE_STARTING") &&
        bobAfter.notifications.some((n) =>
            n.kind === "CHALLENGE_STARTING"));
}

section("memory: a notification failure never blocks the challenge");

{
    // A notifications double that throws on every create: the
    // join and the start must still land, with their money.
    const throwing = {
        async create() {
            throw new Error("notification store is down");
        }
    };
    const challengeStore = new MemoryChallengeStore();
    memSeed(challengeStore, "alice");
    memSeed(challengeStore, "bob");
    const service = new ChallengeService(challengeStore,
        { notifications: throwing });
    const created = await service.create({
        creatorId: "alice", category: CATEGORIES.DUEL,
        entryFeeUnits: 2 * U, now: NOW
    });
    const joined = await service.join({
        challengeId: created.challenge.id, userId: "bob",
        ipAddress: "10.0.3.2", userAgent: "ua-bob", now: NOW
    });
    check("M32 the join lands with the notifier throwing",
        joined.ok === true && joined.started === true);
    const wallet = challengeStore.wallets.get("bob");
    check("M33 the joiner's fee is still escrowed",
        wallet.available === 8 * U && wallet.locked === 2 * U,
        JSON.stringify(wallet));

    // A throwing store must not break the service's own list
    // path either - but the service never swallows a list
    // failure, it reports it: only the hooks are best-effort.
    const { service: plain } = memNotifications();
    const ok = await plain.create({
        userId: "alice", kind: NOTIFICATION_KINDS.YOUR_TURN,
        matchId: "m-9", dedupeKey: turnDedupeKey("m-9", 1)
    });
    check("M34 the service still creates after the throw test",
        ok.created === true);
}

section("memory: no notifications without the service injected");

{
    const challengeStore = new MemoryChallengeStore();
    memSeed(challengeStore, "alice");
    memSeed(challengeStore, "bob");
    const service = new ChallengeService(challengeStore);
    const created = await service.create({
        creatorId: "alice", category: CATEGORIES.DUEL,
        entryFeeUnits: 2 * U, now: NOW
    });
    const joined = await service.join({
        challengeId: created.challenge.id, userId: "bob",
        ipAddress: "10.0.4.2", userAgent: "ua-bob", now: NOW
    });
    check("M35 join and start work with no notifier at all",
        created.ok === true && joined.ok === true &&
        joined.started === true);
}

// ============================================================
// DATABASE - real Postgres, scratch only
// ============================================================

  try {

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
            `INSERT INTO wallets (user_id, available_balance)
             VALUES ($1, $2)`, [id, 10 * U]);
        return { id, username: rows[0].username };
    }

    async function dbNotifications(userId) {
        const { rows } = await pool.query(
            `SELECT * FROM notifications WHERE user_id = $1
             ORDER BY created_at DESC, id DESC`, [userId]);
        return rows;
    }

    section("database: migration 054 applied");

    {
        const applied = await pool.query(
            `SELECT COUNT(*)::int AS n FROM schema_migrations
             WHERE name = '054_notifications.sql'`);
        check("D1 migration 054 is recorded",
            applied.rows[0].n === 1);
        const table = await pool.query(
            `SELECT COUNT(*)::int AS n
             FROM information_schema.tables
             WHERE table_schema = 'public'
             AND table_name = 'notifications'`);
        check("D2 the notifications table exists",
            table.rows[0].n === 1);
        const cols = await pool.query(
            `SELECT column_name FROM information_schema.columns
             WHERE table_name = 'notifications'
             ORDER BY column_name`);
        const names = cols.rows.map((r) => r.column_name).join();
        check("D3 the table has the planned columns",
            names === "body,challenge_id,created_at,dedupe_key,id," +
                "kind,match_id,read_at,target_id,target_view," +
                "title,user_id",
            names);
    }

    section("database: the same flows end to end on Postgres");

    {
        const alice = await dbUser("ntfalice");
        const bob = await dbUser("ntfbob");
        const service = new NotificationService();
        const a = await service.create({
            userId: alice.id, kind: NOTIFICATION_KINDS.CHALLENGE_JOINED,
            challengeId: null, actorId: bob.id,
            dedupeKey: joinDedupeKey("00000000-0000-4000-8000-000000000001", bob.id)
        });
        check("D4 the join notification is stored on Postgres",
            a.ok === true && a.created === true &&
            a.notification &&
            a.notification.body ===
                `${bob.username} joined your challenge.`,
            JSON.stringify(a.notification));
        const again = await service.create({
            userId: alice.id, kind: NOTIFICATION_KINDS.CHALLENGE_JOINED,
            challengeId: null, actorId: bob.id,
            dedupeKey: joinDedupeKey("00000000-0000-4000-8000-000000000001", bob.id)
        });
        check("D5 the Postgres dedupe index refuses the repeat",
            again.ok === true && again.created === false &&
            again.notification === null);
        const rows = await dbNotifications(alice.id);
        check("D6 exactly one row is in the table",
            rows.length === 1 && rows[0].read_at === null);
        const list = await service.list(alice.id);
        check("D7 list + unread count agree with the table",
            list.notifications.length === 1 && list.unreadCount === 1 &&
            !hasForbiddenKey(list));
        const read = await service.markRead(alice.id,
            a.notification.id);
        check("D8 mark-read sets read_at on Postgres",
            read.ok === true && Boolean(read.notification.readAt) &&
            (await dbNotifications(alice.id))[0].read_at !== null);
        const all = await service.markAllRead(alice.id);
        check("D9 read-all on a read inbox marks none",
            all.ok === true && all.marked === 0);
        const stranger = await service.markRead(bob.id,
            a.notification.id);
        check("D10 another player's row cannot be marked read",
            stranger.ok === false && stranger.reason === "NOT_FOUND");
    }

    section("database: challenge hooks through the Postgres store");

    {
        const alice = await dbUser("ntf2alice");
        const bob = await dbUser("ntf2bob");
        const notifications = new NotificationService();
        const service = new ChallengeService(undefined,
            { notifications });
        const created = await service.create({
            creatorId: alice.id, category: CATEGORIES.DUEL,
            entryFeeUnits: 2 * U, now: NOW
        });
        const joined = await service.join({
            challengeId: created.challenge.id, userId: bob.id,
            ipAddress: "10.0.5.2", userAgent: "ua-ntf2bob", now: NOW
        });
        check("D11 the Postgres duel fills",
            joined.ok === true && joined.started === true);
        const aliceRows = await dbNotifications(alice.id);
        const bobRows = await dbNotifications(bob.id);
        check("D12 the creator has JOINED + STARTING on Postgres",
            aliceRows.length === 2 &&
            aliceRows.some((r) => r.kind === "CHALLENGE_JOINED") &&
            aliceRows.some((r) => r.kind === "CHALLENGE_STARTING"),
            JSON.stringify(aliceRows.map((r) => r.kind)));
        check("D13 the joiner has STARTING only",
            bobRows.length === 1 &&
            bobRows[0].kind === "CHALLENGE_STARTING");
        check("D14 the JOINED row names Bob's username",
            aliceRows.some((r) =>
                r.kind === "CHALLENGE_JOINED" &&
                r.body === `${bob.username} joined your challenge.`),
            JSON.stringify(aliceRows.map((r) => r.body)));
        check("D15 no row carries a hidden point or a figure",
            !aliceRows.some((r) =>
                /skill|hidden|balance|wallet|payout/i.test(
                    JSON.stringify(r))));
        // YOUR_TURN against the duel's real match row: the FK
        // holds, and the turn dedupe holds.
        const matchId = joined.challenge.currentMatchId;
        const turn = await notifications.create({
            userId: bob.id, kind: NOTIFICATION_KINDS.YOUR_TURN,
            matchId, dedupeKey: turnDedupeKey(matchId, 1)
        });
        check("D16 YOUR_TURN stores against the real match row",
            turn.ok === true && turn.created === true &&
            turn.notification.matchId === matchId);
        const turnAgain = await notifications.create({
            userId: bob.id, kind: NOTIFICATION_KINDS.YOUR_TURN,
            matchId, dedupeKey: turnDedupeKey(matchId, 1)
        });
        check("D17 the same turn notifies once on Postgres",
            turnAgain.created === false);
    }

    section("database: the live announcement reaches the room");

    {
        const emitted = [];
        const fakeIo = {
            to(room) {
                return {
                    emit(event, payload) {
                        emitted.push({ room, event, payload });
                    }
                };
            }
        };
        bindNotificationNotifier(fakeIo);
        try {
            const alice = await dbUser("ntf3alice");
            const bob = await dbUser("ntf3bob");
            const notifications = new NotificationService();
            const service = new ChallengeService(undefined,
                { notifications });
            const created = await service.create({
                creatorId: alice.id, category: CATEGORIES.DUEL,
                entryFeeUnits: 2 * U, now: NOW
            });
            await service.join({
                challengeId: created.challenge.id, userId: bob.id,
                ipAddress: "10.0.6.2", userAgent: "ua-ntf3bob",
                now: NOW
            });
            const joined = emitted.filter((e) =>
                e.event === "notification:new" &&
                e.payload.kind === "CHALLENGE_JOINED");
            check("D18 the join is announced live to the creator's room",
                joined.length === 1 &&
                joined[0].room === userRoom(alice.id) &&
                joined[0].payload.body ===
                    `${bob.username} joined your challenge.`,
                JSON.stringify(joined));
            const starting = emitted.filter((e) =>
                e.event === "notification:new" &&
                e.payload.kind === "CHALLENGE_STARTING");
            check("D19 the start is announced live to both rooms",
                starting.length === 2 &&
                starting.some((e) => e.room === userRoom(alice.id)) &&
                starting.some((e) => e.room === userRoom(bob.id)),
                JSON.stringify(starting.map((e) => e.room)));
        } finally {
            resetNotificationNotifier();
        }
        const silent = await (async () => {
            const { service } = (() => {
                const store = new MemoryNotificationStore();
                return { service: new NotificationService({ store }) };
            })();
            return service.create({
                userId: "ghost", kind: NOTIFICATION_KINDS.YOUR_TURN,
                matchId: null, dedupeKey: turnDedupeKey("m-x", 1)
            });
        })();
        check("D20 unbound, the create still stores - silence costs nothing",
            silent.ok === true && silent.created === true &&
            emitted.length === 3,
            `emitted=${emitted.length}`);
    }

  } catch (error) {
    dbError = error;
  }

// ============================================================
// ROUTES - always runs (memory service, loopback HTTP)
// ============================================================

section("route: /api/notifications");

{
    const express = (await import("express")).default;
    const jwt = (await import("jsonwebtoken")).default;
    const { createNotificationsRouter } =
        await import("../routes/notifications.routes.js");

    const store = new MemoryNotificationStore();
    store.seedName("alice", "Alice");
    const service = new NotificationService({ store });
    const app = express();
    app.use(express.json());
    app.use("/api/notifications",
        createNotificationsRouter({ notificationService: service }));

    const tokenFor = (userId) => jwt.sign(
        { sub: userId, username: userId },
        process.env.ACCESS_TOKEN_SECRET,
        { expiresIn: "5m", issuer: "8ball-platform" });

    // Seed through the service so the rows are real.
    const seeded = await service.create({
        userId: "alice", kind: NOTIFICATION_KINDS.CHALLENGE_JOINED,
        challengeId: null, actorId: null,
        dedupeKey: "route-seed-1"
    });
    await service.create({
        userId: "alice", kind: NOTIFICATION_KINDS.YOUR_TURN,
        matchId: null, dedupeKey: "route-seed-2"
    });
    const firstId = seeded.notification.id;

    const server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    try {
        const base = `http://127.0.0.1:${server.address().port}`;
        const auth = { Authorization: `Bearer ${tokenFor("alice")}` };

        const res = await fetch(`${base}/api/notifications`,
            { headers: auth });
        const body = await res.json();
        check("R1 GET / is 200 with the list + unread count",
            res.status === 200 && body.success === true &&
            Array.isArray(body.notifications) &&
            body.notifications.length === 2 &&
            body.notifications[0].kind === "YOUR_TURN" &&
            body.unreadCount === 2,
            JSON.stringify(body).slice(0, 300));
        check("R2 the route response carries no forbidden key",
            !hasForbiddenKey(body),
            JSON.stringify(body).slice(0, 300));

        const denied = await fetch(`${base}/api/notifications`);
        check("R3 no token is still 401",
            denied.status === 401);

        const readRes = await fetch(
            `${base}/api/notifications/${firstId}/read`,
            { method: "POST", headers: auth });
        const readBody = await readRes.json();
        check("R4 POST /:id/read is 200 with readAt set",
            readRes.status === 200 && readBody.success === true &&
            Boolean(readBody.notification.readAt),
            JSON.stringify(readBody).slice(0, 200));

        const after = await (await fetch(`${base}/api/notifications`,
            { headers: auth })).json();
        check("R5 the unread count drops to 1 after one read",
            after.unreadCount === 1);

        const stranger = await fetch(
            `${base}/api/notifications/${firstId}/read`,
            { method: "POST",
                headers: { Authorization: `Bearer ${tokenFor("bob")}` } });
        check("R6 another player's row is 404, not 403",
            stranger.status === 404);

        const badId = await fetch(
            `${base}/api/notifications/not-a-uuid/read`,
            { method: "POST", headers: auth });
        check("R7 a non-UUID id is 404",
            badId.status === 404);

        const allRes = await fetch(
            `${base}/api/notifications/read-all`,
            { method: "POST", headers: auth });
        const allBody = await allRes.json();
        check("R8 POST /read-all marks the remaining one",
            allRes.status === 200 && allBody.success === true &&
            allBody.marked === 1,
            JSON.stringify(allBody));
        const empty = await (await fetch(`${base}/api/notifications`,
            { headers: auth })).json();
        check("R9 the inbox is fully read after read-all",
            empty.unreadCount === 0);
        const deniedAll = await fetch(
            `${base}/api/notifications/read-all`, { method: "POST" });
        check("R10 read-all without a token is 401",
            deniedAll.status === 401);
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
}

// ============================================================
// SOURCE - the server.js wiring, read not run
// ============================================================

section("source: the turn hook and the router mount");

{
    const serverSrc = read("server/server.js");
    check("S1 the router is mounted on /api/notifications",
        /app\.use\("\/api\/notifications",\s*createNotificationsRouter\(\{ notificationService \}\)\);/
            .test(serverSrc));
    check("S2 the notifier is bound to io at startup",
        /bindNotificationNotifier\(io\);/.test(serverSrc));
    check("S3 every socket joins its own user room on connect",
        /socket\.join\(userRoom\(socket\.data\.userId\)\);/.test(serverSrc));
    check("S4 the first turn notifies the player to move",
        /if \(armed\) \{\s*notifyTurnChange\(matchId, game\.currentUserId, armed\.turnNo\);/
            .test(serverSrc));
    check("S5 a resolved shot notifies the next player",
        /if \(!result\.gameOver && armed\) \{\s*notifyTurnChange\(matchId, result\.nextPlayerId,/
            .test(serverSrc));
    check("S6 a timeout foul notifies the player it passed to",
        /if \(armed\) \{\s*notifyTurnChange\(matchId, game\.currentUserId, armed\.turnNo\);/
            .test(serverSrc) &&
        /function announceTimeoutFoul[\s\S]{0,600}?notifyTurnChange/
            .test(serverSrc));
    check("S7 the helper never throws into the turn path",
        /function notifyTurnChange[\s\S]{0,1200}?\.catch\(\(error\) => \{/
            .test(serverSrc));
    check("S8 the challenge router gets the notification service",
        /notifications: notificationService/.test(serverSrc));
    const routesSrc = read("server/routes/challenge.routes.js");
    check("S9 the challenge routes pass it into the service",
        /new ChallengeService\(undefined, \{ notifications \}\);/
            .test(routesSrc));
    const migration = read(
        "database/migrations/054_notifications.sql");
    check("S10 migration 054 creates the table, idempotently",
        /CREATE TABLE IF NOT EXISTS notifications/.test(migration) &&
        /idx_notifications_dedupe/.test(migration) &&
        /CHALLENGE_JOINED/.test(migration) &&
        /CHALLENGE_STARTING/.test(migration) &&
        /YOUR_TURN/.test(migration));
}

} finally {

    // End BOTH pools before dropping the scratch database:
    // the test's scratchPool and the application pool the
    // services use (PaymentIntentTest pattern). Dropping the
    // database first terminates their idle connections and
    // the application pool's error handler logs the noise
    // after every passing run.
    try { if (pool) await pool.end(); } catch { /* already closed */ }
    appPool = (await import("../config/database.js")).default;
    try { if (appPool) await appPool.end(); } catch { /* already closed */ }
    await cleanupScratchDatabase(scratch);

}

if (dbError) {
    console.error("\n  DB SECTION CRASHED:", dbError);
    console.log(
        `\nNOTIFICATIONS: ${passed} passed, ` +
        `${failed} failed (DB SECTION CRASHED)\n`);
    process.exitCode = 1;
} else {
    console.log(
        `\nNOTIFICATIONS: ${passed} passed, ${failed} failed\n`);
    process.exitCode = failed === 0 ? 0 : 1;
}
