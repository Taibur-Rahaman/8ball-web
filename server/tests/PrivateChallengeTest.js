// ============================================================
// PRIVATE FRIEND CHALLENGE TEST (Wave 6, 2026-12-15)
// ============================================================
//
// True targeted challenge: only the invited friend may join,
// hidden from everyone else's board/detail, no Global Chat
// card, invitee notification + MY CHALLENGES entry, decline /
// cancel / expiry refund through the existing escrow paths,
// partner + tier-lock + level-tier + same-device guards still
// apply, practice private is free, open challenges unchanged.
//
// Memory stores only, plus one route-level section (loopback
// HTTP, dummy token secrets - never real secrets).
//
// Run: node server/tests/PrivateChallengeTest.js

process.env.ACCESS_TOKEN_SECRET ||= "test-dummy-secret-123";
process.env.REFRESH_TOKEN_SECRET ||= "test-dummy-refresh-123";

import "./support/severApplicationDatabase.js";

import express from "express";
import jwt from "jsonwebtoken";

import ChallengeService, {
    MemoryChallengeStore
} from "../services/ChallengeService.js";
import NotificationService, {
    MemoryNotificationStore,
    NOTIFICATION_KINDS,
    inviteDedupeKey,
    textFor
} from "../services/NotificationService.js";
import ChatService from "../services/ChatService.js";
import { UNITS_PER_USDT as U } from "../../src/shared/money.js";

const { createChallengeRouter } =
    await import("../routes/challenge.routes.js");

// Launch P0 (Lane 8 F1/F2): paid challenge/shop routes now call
// the compliance boundary, which refuses while unconfigured.
// This suite tests private-challenge behaviour, not that refusal (pinned in
// MoneyBoundaryGatesTest), so it installs the sandbox pass
// policy through the test-only seam.
const { __setPolicyForTests, sandboxPolicy } =
    await import("../compliance/EligibilityService.js");
__setPolicyForTests(sandboxPolicy({ NODE_ENV: "development" }));


let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
function section(t) { console.log(`\n  -- ${t} --`); }

// Real clock: getBoard() runs the expiry sweep at Date.now(),
// so a fixed past NOW would expire every challenge on read.
const NOW = Date.now();
let net = 0;
function setup() {
    const store = new MemoryChallengeStore();
    const notifStore = new MemoryNotificationStore();
    const notifications = new NotificationService(
        { store: notifStore });
    const service = new ChallengeService(store, { notifications });
    return { store, notifStore, notifications, service };
}
function seed(store, id, opts = {}) {
    net += 1;
    store.seedPlayer(id, {
        available: 20 * U, rating: 1000,
        lastIp: `10.7.7.${net}`, lastUserAgent: `ua-${id}`,
        ...opts
    });
    return { ipAddress: `10.7.7.${net}`, userAgent: `ua-${id}` };
}
const bal = (store, id) => store.wallets.get(id).available;
const locked = (store, id) => store.wallets.get(id).locked;

console.log("\nPRIVATE FRIEND CHALLENGE\n");

// ---- A: create, visibility, notification ----
section("A create + visibility + notification");
{
    const { store, notifStore, notifications, service } = setup();
    const aNet = seed(store, "alice");
    seed(store, "bob"); seed(store, "carol");
    store.seedFriendship("alice", "bob");
    notifStore.seedName("alice", "Alice");

    const created = await service.create({
        creatorId: "alice", category: "DUEL",
        entryFeeUnits: 2 * U, invitedUserId: "bob",
        ...aNet, now: NOW
    });
    check("A1 private duel created", created.ok,
        JSON.stringify(created));
    const ch = created.challenge;
    check("A2 marked private, invitee named",
        ch.isPrivate === true && ch.invitedUserId === "bob" &&
        ch.viewerRole === "CREATOR" && ch.canCancel === true &&
        ch.canJoin === false);
    check("A3 creator fee escrowed at create",
        bal(store, "alice") === 18 * U && locked(store, "alice") === 2 * U);
    check("A4 invitee not charged yet",
        bal(store, "bob") === 20 * U && locked(store, "bob") === 0);

    const bobBoard = await service.getBoard("bob");
    const carolBoard = await service.getBoard("carol");
    const anonBoard = await service.getBoard();
    check("A5 invitee board lists it, canJoin + canDecline",
        bobBoard.challenges.length === 1 &&
        bobBoard.challenges[0].canJoin === true &&
        bobBoard.challenges[0].canDecline === true &&
        bobBoard.challenges[0].viewerRole === "INVITEE");
    check("A6 stranger board hides it",
        carolBoard.challenges.length === 0);
    check("A7 anonymous board hides it",
        anonBoard.challenges.length === 0);
    const aliceBoard = await service.getBoard("alice");
    check("A8 creator board lists it",
        aliceBoard.challenges.length === 1);

    check("A9 stranger detail is NOT_FOUND",
        (await service.getChallenge(ch.id, "carol")).reason ===
            "NOT_FOUND");
    check("A10 invitee detail reads it",
        (await service.getChallenge(ch.id, "bob")).ok === true);
    check("A11 no-viewer detail hides it",
        (await service.getChallenge(ch.id)).reason === "NOT_FOUND");

    const bobMine = await service.getMine("bob");
    check("A12 invitee MY CHALLENGES holds the invite pre-join",
        bobMine.challenges.length === 1 &&
        bobMine.challenges[0].id === ch.id);
    check("A13 stranger MY CHALLENGES is empty",
        (await service.getMine("carol")).challenges.length === 0);

    const bobNotifs = await notifications.list("bob");
    check("A14 invitee notified CHALLENGE_INVITED, naming Alice",
        bobNotifs.notifications.length === 1 &&
        bobNotifs.notifications[0].kind === "CHALLENGE_INVITED" &&
        bobNotifs.notifications[0].challengeId === ch.id &&
        bobNotifs.notifications[0].body.includes("Alice"));
    check("A15 creator/stranger not notified",
        (await notifications.list("alice")).notifications.length === 0 &&
        (await notifications.list("carol")).notifications.length === 0);
    check("A16 dedupe key + wording carry no figure",
        inviteDedupeKey("c1", "bob") === "challenge:c1:invited:bob" &&
        !/\d/.test(textFor(NOTIFICATION_KINDS.CHALLENGE_INVITED,
            { actorName: "Alice" }).body.replace("Alice", "")));
}

// ---- B: only the invitee joins; settle; private rematch ----
section("B join gate, settlement, rematch");
{
    const { store, service } = setup();
    seed(store, "alice"); const bNet = seed(store, "bob");
    const cNet = seed(store, "carol");
    store.seedFriendship("alice", "bob");
    const { challenge: ch } = await service.create({
        creatorId: "alice", category: "DUEL",
        entryFeeUnits: 2 * U, invitedUserId: "bob", now: NOW
    });

    const refused = await service.join({
        challengeId: ch.id, userId: "carol", ...cNet, now: NOW });
    check("B1 non-invitee join refused NOT_INVITED",
        refused.ok === false && refused.reason === "NOT_INVITED");
    check("B2 refused join moved no escrow",
        bal(store, "carol") === 20 * U && locked(store, "carol") === 0 &&
        store.escrows.filter((e) => e.status === "LOCKED").length === 1);

    const joined = await service.join({
        challengeId: ch.id, userId: "bob", ...bNet, now: NOW });
    check("B3 invitee join fills and auto-starts",
        joined.ok && joined.started === true &&
        joined.challenge.status === "IN_PROGRESS");
    check("B4 invitee fee escrowed at join",
        bal(store, "bob") === 18 * U && locked(store, "bob") === 2 * U);

    await service.enterTable({ challengeId: ch.id, userId: "alice" });
    await service.enterTable({ challengeId: ch.id, userId: "bob" });
    const result = await service.recordResult({
        challengeId: ch.id, winnerId: "bob", reporterId: "alice" });
    check("B5 result completes the private duel",
        result.ok && result.challenge.status === "COMPLETED");
    // Pot 4 USDT, 10% fee: winner +3.6 on top of 18 available.
    check("B6 winner paid pot minus 10% fee",
        bal(store, "bob") === 18 * U + 3600000 &&
        locked(store, "bob") === 0 && locked(store, "alice") === 0);

    const rematch = await service.rematch({
        challengeId: ch.id, userId: "bob", now: NOW });
    check("B7 rematch is private back to the opponent",
        rematch.ok && rematch.challenge.isPrivate === true &&
        rematch.challenge.invitedUserId === "alice" &&
        rematch.challenge.creatorId === "bob");
    check("B8 rematch hidden from stranger board",
        (await service.getBoard("carol")).challenges.length === 0);
}

// ---- C: practice private is free ----
section("C practice private");
{
    const { store, service } = setup();
    seed(store, "alice"); const bNet = seed(store, "bob");
    store.seedFriendship("alice", "bob");
    const created = await service.create({
        creatorId: "alice", category: "PRACTICE",
        entryFeeUnits: 0, invitedUserId: "bob", now: NOW });
    check("C1 free private practice created", created.ok &&
        created.challenge.entryFeeUnits === 0);
    check("C2 no escrow, no ledger",
        store.escrows.length === 0 && store.ledger.length === 0);
    const joined = await service.join({
        challengeId: created.challenge.id, userId: "bob",
        ...bNet, now: NOW });
    check("C3 invitee joins free and starts",
        joined.ok && joined.started === true);
    await service.enterTable(
        { challengeId: created.challenge.id, userId: "alice" });
    await service.enterTable(
        { challengeId: created.challenge.id, userId: "bob" });
    const result = await service.recordResult({
        challengeId: created.challenge.id,
        winnerId: "alice", reporterId: "bob" });
    check("C4 completes with no money moved",
        result.ok && bal(store, "alice") === 20 * U &&
        bal(store, "bob") === 20 * U && store.ledger.length === 0);
}

// ---- D: decline / cancel / expiry refund ----
section("D decline, cancel, expiry");
{
    const { store, service } = setup();
    seed(store, "alice"); seed(store, "bob"); seed(store, "carol");
    store.seedFriendship("alice", "bob");
    const { challenge: ch } = await service.create({
        creatorId: "alice", category: "DUEL",
        entryFeeUnits: 2 * U, invitedUserId: "bob", now: NOW });
    check("D1 stranger cannot decline",
        (await service.decline({ challengeId: ch.id, userId: "carol" }))
            .reason === "NOT_INVITEE");
    check("D2 creator cannot decline own invite",
        (await service.decline({ challengeId: ch.id, userId: "alice" }))
            .reason === "NOT_INVITEE");
    const declined = await service.decline(
        { challengeId: ch.id, userId: "bob" });
    check("D3 invitee decline cancels",
        declined.ok && declined.challenge.status === "CANCELLED");
    check("D4 decline refunds creator in full",
        bal(store, "alice") === 20 * U && locked(store, "alice") === 0 &&
        store.ledger.some((l) => l.type === "CHALLENGE_REFUND"));

    const again = await service.create({
        creatorId: "alice", category: "DUEL",
        entryFeeUnits: 2 * U, invitedUserId: "bob", now: NOW });
    check("D5 re-invite allowed after decline", again.ok);
    const cancelled = await service.cancel(
        { challengeId: again.challenge.id, userId: "alice" });
    check("D6 creator cancel refunds",
        cancelled.ok && bal(store, "alice") === 20 * U);

    const third = await service.create({
        creatorId: "alice", category: "DUEL",
        entryFeeUnits: 2 * U, invitedUserId: "bob", now: NOW });
    const swept = await service.expireSweep(
        { now: NOW + 10 * 60_000 + 1 });
    check("D7 unanswered invite expires via the sweep",
        swept.expired.includes(third.challenge.id));
    check("D8 expiry refunds creator in full",
        bal(store, "alice") === 20 * U && locked(store, "alice") === 0);
    check("D9 expired invite no longer joinable",
        (await service.join({ challengeId: third.challenge.id,
            userId: "bob", now: NOW })).reason === "NOT_OPEN");
}

// ---- E: guards ----
section("E guards");
{
    const { store, service } = setup();
    seed(store, "alice"); seed(store, "bob"); seed(store, "carol");
    store.seedFriendship("alice", "bob");
    const base = { creatorId: "alice", category: "DUEL",
        entryFeeUnits: 2 * U, now: NOW };
    check("E1 self-invite refused",
        (await service.create({ ...base, invitedUserId: "alice" }))
            .reason === "BAD_INVITEE");
    check("E2 private bracket refused",
        (await service.create({ ...base, category: "BRACKET",
            size: 4, invitedUserId: "bob" }))
            .reason === "PRIVATE_CATEGORY");
    check("E3 private King refused",
        (await service.create({ ...base, category: "KING",
            invitedUserId: "bob" })).reason === "PRIVATE_CATEGORY");
    check("E4 non-friend invite refused",
        (await service.create({ ...base, invitedUserId: "carol" }))
            .reason === "NOT_FRIENDS");
    check("E5 unknown invitee refused",
        (await service.create({ ...base, invitedUserId: "ghost" }))
            .reason === "NOT_FOUND");
    check("E6 refusals escrowed nothing",
        bal(store, "alice") === 20 * U && store.escrows.length === 0);

    const ok = await service.create({ ...base, invitedUserId: "bob" });
    check("E7 first invite lands", ok.ok);
    check("E8 second open invite to same friend refused",
        (await service.create({ ...base, invitedUserId: "bob" }))
            .reason === "PRIVATE_PENDING");
    check("E9 crossing invite (bob -> alice) refused",
        (await service.create({ creatorId: "bob", category: "DUEL",
            entryFeeUnits: 2 * U, invitedUserId: "alice", now: NOW }))
            .reason === "PRIVATE_PENDING");
}
{
    // Partner + tier-lock + level-tier against the invitee.
    const { store, service } = setup();
    seed(store, "alice");
    seed(store, "partner", { accountType: "influencer" });
    store.seedFriendship("alice", "partner");
    check("E10 paid invite to partner refused at create",
        (await service.create({ creatorId: "alice", category: "DUEL",
            entryFeeUnits: 2 * U, invitedUserId: "partner", now: NOW }))
            .reason === "PARTNER_ACCOUNT");
    check("E11 free practice invite to partner allowed",
        (await service.create({ creatorId: "alice",
            category: "PRACTICE", entryFeeUnits: 0,
            invitedUserId: "partner", now: NOW })).ok === true);
    check("E12 no escrow locked for the refused paid invite",
        bal(store, "alice") === 20 * U);
}
{
    const { store, service } = setup();
    seed(store, "alice", { rating: 1600, available: 200 * U });
    seed(store, "bob", { rating: 1000, available: 200 * U });
    store.seedFriendship("alice", "bob");
    // 25 USDT is Gold: two bands above Bronze bob.
    check("E13 tier-locked invitee refused at create",
        (await service.create({ creatorId: "alice", category: "DUEL",
            entryFeeUnits: 25 * U, invitedUserId: "bob", now: NOW }))
            .reason === "TIER_LOCK");
}
{
    const { store, service } = setup();
    seed(store, "alice", { level: 1 });
    const bNet = seed(store, "bob", { level: 30 });
    store.seedFriendship("alice", "bob");
    // Fixture cutoffs only (never Sir's numbers): activates the
    // level-tier guard the way LevelTierConfigTest does.
    store.levelTierConfig = {
        enabled: true, matchLevelWindow: 5,
        cutoffs: { SILVER: 10, GOLD: 20, DIAMOND: 30, TITANIUM: 40 },
        bronzeBlockedVs: ["DIAMOND", "TITANIUM"],
        titaniumFeeFloor: null
    };
    const refused = await service.create({
        creatorId: "alice", category: "DUEL",
        entryFeeUnits: 2 * U, invitedUserId: "bob", now: NOW });
    check("E14 level-tier guard refuses at create (active config)",
        refused.ok === false &&
        ["LEVEL_WINDOW", "TIER_BLOCKED"].includes(refused.reason),
        JSON.stringify(refused));
    check("E15 practice invite exempt from level tiers",
        (await service.create({ creatorId: "alice",
            category: "PRACTICE", entryFeeUnits: 0,
            invitedUserId: "bob", now: NOW })).ok === true);
    void bNet;
}
{
    // Same-device still applies at join.
    const { store, service } = setup();
    const aNet = seed(store, "alice");
    seed(store, "bob");
    store.seedFriendship("alice", "bob");
    const { challenge: ch } = await service.create({
        creatorId: "alice", category: "DUEL",
        entryFeeUnits: 2 * U, invitedUserId: "bob", ...aNet, now: NOW });
    const joined = await service.join({
        challengeId: ch.id, userId: "bob",
        ipAddress: aNet.ipAddress, userAgent: "ua-bob", now: NOW });
    check("E16 same-device invitee join refused",
        joined.ok === false && joined.reason === "SAME_DEVICE");
}

// ---- F: open challenges unchanged ----
section("F open board unchanged");
{
    const { store, service } = setup();
    seed(store, "alice"); const cNet = seed(store, "carol");
    const created = await service.create({
        creatorId: "alice", category: "DUEL",
        entryFeeUnits: 2 * U, now: NOW });
    check("F1 open create has no invitee",
        created.ok && created.challenge.isPrivate === false &&
        created.challenge.invitedUserId === null);
    check("F2 stranger board lists the open duel",
        (await service.getBoard("carol")).challenges.length === 1);
    check("F3 anonymous board lists the open duel",
        (await service.getBoard()).challenges.length === 1);
    const joined = await service.join({
        challengeId: created.challenge.id, userId: "carol",
        ...cNet, now: NOW });
    check("F4 anyone may still join an open duel",
        joined.ok && joined.started === true);
}

// ---- G: route level - no chat card, per-viewer board ----
section("G routes + chat card lock");
{
    const ALICE = "11111111-1111-4111-8111-111111111111";
    const BOB = "22222222-2222-4222-8222-222222222222";
    const CAROL = "33333333-3333-4333-8333-333333333333";
    const store = new MemoryChallengeStore();
    const notifStore = new MemoryNotificationStore();
    const notifications = new NotificationService(
        { store: notifStore });
    const service = new ChallengeService(store, { notifications });
    seed(store, ALICE); seed(store, BOB); seed(store, CAROL);
    store.seedFriendship(ALICE, BOB);

    const chatMessages = [];
    const chatService = new ChatService({ store: {
        async getAccount(id) { return { username: id.slice(0, 4) }; },
        async insertMessage(row) {
            const saved = { id: `m${chatMessages.length + 1}`,
                user_id: null, created_at: new Date(), ...row };
            chatMessages.push(saved);
            return saved;
        }
    } });
    // Direct lock: the chat service itself refuses a private card.
    const direct = await chatService.postChallengeMessage({
        userId: ALICE,
        challenge: { isPrivate: true, invitedUserId: BOB,
            category: "DUEL", entryFeeUnits: 2 * U, size: 2 },
        event: "created"
    });
    check("G1 ChatService refuses a private card",
        direct.ok === false && direct.error === "PRIVATE_CHALLENGE" &&
        chatMessages.length === 0);

    const app = express();
    app.use(express.json());
    app.use("/api/challenges", createChallengeRouter({
        service, chatService, notifications }));
    const server = app.listen(0);
    await new Promise((r) => server.once("listening", r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const tokenFor = (id) => jwt.sign({ sub: id, username: id },
        process.env.ACCESS_TOKEN_SECRET,
        { expiresIn: "5m", issuer: "8ball-platform" });
    let ipN = 100;
    async function call(id, method, path, body) {
        ipN += 1;
        const res = await fetch(`${base}${path}`, {
            method,
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${tokenFor(id)}`,
                "X-Forwarded-For": `10.8.8.${ipN}`,
                "User-Agent": `ua-route-${id.slice(0, 4)}-${ipN}`
            },
            body: body === undefined ? undefined : JSON.stringify(body)
        });
        return { status: res.status,
            body: await res.json().catch(() => null) };
    }
    try {
        const created = await call(ALICE, "POST", "/api/challenges", {
            category: "DUEL", entryFeeUnits: 2 * U,
            invitedUserId: BOB });
        check("G2 private create over HTTP",
            created.status === 200 && created.body.success === true &&
            created.body.challenge.isPrivate === true,
            JSON.stringify(created.body));
        check("G3 no Global Chat card posted for it",
            chatMessages.length === 0);
        const id = created.body.challenge.id;

        const carolBoard = await call(CAROL, "GET", "/api/challenges");
        check("G4 stranger board over HTTP hides it",
            carolBoard.body.challenges.length === 0);
        const bobBoard = await call(BOB, "GET", "/api/challenges");
        check("G5 invitee board over HTTP lists it",
            bobBoard.body.challenges.length === 1);

        const refused = await call(CAROL, "POST",
            `/api/challenges/${id}/join`);
        check("G6 non-invitee join is 403 NOT_INVITED",
            refused.status === 403 &&
            refused.body.error === "NOT_INVITED");

        const declined = await call(BOB, "POST",
            `/api/challenges/${id}/decline`);
        check("G7 invitee decline over HTTP refunds creator",
            declined.status === 200 && bal(store, ALICE) === 20 * U);

        const open = await call(ALICE, "POST", "/api/challenges", {
            category: "DUEL", entryFeeUnits: 2 * U });
        check("G8 open create still posts its chat card",
            open.status === 200 && chatMessages.length === 1 &&
            chatMessages[0].kind === "challenge");
    } finally {
        server.close();
    }
}

console.log(`\nPRIVATE CHALLENGE: ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
