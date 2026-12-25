// ============================================================
// CHAT <-> CHALLENGES HOOK (Worker D, 2026-12-12)
// ============================================================
//
// The joint test for cross-workstream issues 5 and 6: a
// challenge posted through POST /api/challenges must appear
// as a kind='challenge' message in Global Chat history, and
// the challenge-a-friend entry (a free Practice duel, the
// terms the result screen sends) must create - or refuse
// with the real reason.
//
// Everything runs against in-memory stores: the challenge
// route gets a ChallengeService over MemoryChallengeStore and
// the SAME ChatService instance the chat router would get,
// so the hook is tested exactly where it lives - the route
// calling ChatService.postChallengeMessage() and announcing
// the card to the room. No database, no network beyond the
// loopback HTTP the test itself serves.
//
//   A  create posts a card: PRACTICE and paid DUEL wordings,
//      public shape (a name, never a user id), live emit
//   B  the formatter: bracket size, filled event
//   C  a join that fills posts the "table is ready" card; a
//      join that does not fill posts nothing extra
//   D  refusals keep their reason: TOO_MANY_OPEN (409),
//      INSUFFICIENT_FUNDS (402) - and post no card
//   E  server speech, not player speech: a brand-new account
//      still gets its card, and a display name that trips a
//      content rule falls back to "A player"
//   F  the challenge-a-friend entry: Practice create succeeds
//      through the route; the 4th open challenge refuses
//      with TOO_MANY_OPEN, the reason the button surfaces
//   G  the hook is optional: a router with no chat service
//      still creates, and a request without a token is 401
//
// Run: node server/tests/ChatChallengeHookTest.js
//      npm test -- --filter=ChatChallengeHook

// The token secrets are read at import time (server/config/
// auth.js fails fast without them), so they must be set
// before the route/service imports below - and because ES
// imports hoist, those two arrive via dynamic import, the
// same pattern RewardsEconomyTest uses. The values are
// dummies for this suite, never real secrets.
process.env.ACCESS_TOKEN_SECRET ||= "test-dummy-secret-123";
process.env.REFRESH_TOKEN_SECRET ||= "test-dummy-refresh-123";

// CP534X.31: this suite reaches config/database.js - ChallengeService
// builds the application pool at import - so the pool must be
// severed first, before any relative or dynamic import. The suite
// itself runs against in-memory stores only, so the sever costs it
// nothing.
import "./support/severApplicationDatabase.js";

import express from "express";
import jwt from "jsonwebtoken";

import ChatService, {
    formatChallengeChatLine
} from "../services/ChatService.js";
import {
    bind as bindChatNotifier,
    reset as resetChatNotifier
} from "../net/chatNotifier.js";
import { UNITS_PER_USDT as U } from "../../src/shared/money.js";

const { createChallengeRouter } =
    await import("../routes/challenge.routes.js");

// Launch P0 (Lane 8 F1/F2): paid challenge/shop routes now call
// the compliance boundary, which refuses while unconfigured.
// This suite tests the chat-card hook, not that refusal (pinned in
// MoneyBoundaryGatesTest), so it installs the sandbox pass
// policy through the test-only seam.
const { __setPolicyForTests, sandboxPolicy } =
    await import("../compliance/EligibilityService.js");
__setPolicyForTests(sandboxPolicy({ NODE_ENV: "development" }));

const { default: ChallengeService, MemoryChallengeStore } =
    await import("../services/ChallengeService.js");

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

console.log("\nCHAT <-> CHALLENGES HOOK\n");

// ---- in-memory chat store, same shape as PostgresChatStore ----

class MemoryChatStore {

    constructor() {
        this.messages = [];
        this.mutes = new Map();
        this.accounts = new Map();
        this.seq = 0;
    }

    account(userId, { ageMs, matchesPlayed, username }) {
        this.accounts.set(userId, {
            username: username || userId,
            created_at: new Date(Date.now() - ageMs),
            matches_played: matchesPlayed
        });
        return userId;
    }

    async getAccount(userId) {
        return this.accounts.get(userId) || null;
    }

    async insertMessage({ userId, username, body, kind }) {
        const row = {
            id: `m${++this.seq}`,
            user_id: userId,
            username,
            body,
            kind,
            created_at: new Date()
        };
        this.messages.push(row);
        return row;
    }

    async listRecent(limit) {
        const cutoff = Date.now() - 24 * 60 * 60 * 1000;
        return this.messages
            .filter((m) => m.created_at.getTime() > cutoff)
            .slice(-limit);
    }

    async pruneOlderThan(cutoff) {
        this.messages = this.messages.filter(
            (m) => m.created_at.getTime() >= cutoff.getTime());
    }

    async countSince(userId, since) {
        return this.messages.filter(
            (m) => m.user_id === userId &&
                m.created_at.getTime() > since.getTime()).length;
    }

    async getMute(userId) {
        return this.mutes.get(userId) || null;
    }

    async setMute(userId, until, count) {
        this.mutes.set(userId, { muted_until: until, mute_count: count });
    }

}

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

const tokenFor = (userId, username) => jwt.sign(
    { sub: userId, username },
    process.env.ACCESS_TOKEN_SECRET,
    { expiresIn: "5m", issuer: "8ball-platform" }
);

// One identity, one network fingerprint: the challenge
// anti-collusion heuristic refuses a paid join from the same
// IP or user-agent as a seated player, so each test player
// posts with their own X-Forwarded-For and User-Agent or a
// same-machine test would trip it on every join.
let netCounter = 0;
function identity(userId, username) {
    netCounter += 1;
    return {
        userId,
        username,
        token: tokenFor(userId, username),
        ip: `10.9.9.${netCounter}`,
        ua: `hook-test-${userId}`
    };
}

function setup() {
    const chatStore = new MemoryChatStore();
    const chatService = new ChatService({ store: chatStore });
    const challengeStore = new MemoryChallengeStore();
    const challengeService = new ChallengeService(challengeStore);
    const app = express();
    app.use(express.json());
    app.use("/api/challenges", createChallengeRouter({
        service: challengeService,
        chatService
    }));
    return { chatStore, chatService, challengeStore, challengeService, app };
}

function seedPlayer(setupResult, who, { available = 10 * U, rating = 1000 } = {}) {
    setupResult.challengeStore.seedPlayer(who.userId, {
        available, rating, lastIp: who.ip, lastUserAgent: who.ua
    });
}

async function serve(app) {
    const server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    return {
        server,
        base: `http://127.0.0.1:${server.address().port}`
    };
}

async function post(base, who, path, body) {
    const res = await fetch(`${base}${path}`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${who.token}`,
            "X-Forwarded-For": who.ip,
            "User-Agent": who.ua
        },
        body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { status: res.status, body: await res.json().catch(() => null) };
}

const challengeCards = (chatStore) =>
    chatStore.messages.filter((m) => m.kind === "challenge");

// ---- A: create posts a card ----

section("A create posts a card");

{
    const s = setup();
    const alice = identity("alice", "Alice");
    s.chatStore.account(alice.userId,
        { ageMs: 30 * DAY, matchesPlayed: 20, username: "Alice" });
    seedPlayer(s, alice);

    const emitted = [];
    bindChatNotifier({
        to: () => ({
            emit: (event, message) => emitted.push({ event, message })
        })
    });
    const { server, base } = await serve(s.app);
    try {
        const created = await post(base, alice, "/api/challenges", {
            category: "PRACTICE", entryFeeUnits: 0, size: null
        });
        check("A1 practice challenge creates",
            created.status === 200 && created.body.success === true &&
            created.body.challenge.category === "PRACTICE",
            JSON.stringify(created.body));
        const cards = challengeCards(s.chatStore);
        check("A2 one challenge card in chat history",
            cards.length === 1, `cards=${cards.length}`);
        check("A3 card names the creator and the free Practice",
            cards[0] && cards[0].body ===
            "Alice threw a free Practice challenge — join it from the CHALLENGES board.",
            cards[0] ? cards[0].body : "no card");
        // The public shape, as a client would read it: a name,
        // never a user id. (The store row underneath does carry
        // user_id - the service strips it before anything
        // leaves the server.)
        const history = await s.chatService.listRecent();
        const publicCard = history.messages
            .find((m) => m.kind === "challenge");
        check("A4 card's public shape has no user id",
            publicCard && !("userId" in publicCard) &&
            !("user_id" in publicCard) &&
            publicCard.username === "Alice",
            JSON.stringify(publicCard));
        check("A5 the card is announced to the room live",
            emitted.length === 1 &&
            emitted[0].event === "chat:message" &&
            emitted[0].message.kind === "challenge" &&
            emitted[0].message.body === cards[0].body,
            JSON.stringify(emitted));

        const paid = await post(base, alice, "/api/challenges", {
            category: "DUEL", entryFeeUnits: 1 * U, size: null
        });
        check("A6 paid duel creates",
            paid.status === 200 && paid.body.success === true,
            JSON.stringify(paid.body));
        const cardsAfter = challengeCards(s.chatStore);
        check("A7 paid card states the fee and category",
            cardsAfter.length === 2 &&
            cardsAfter[1].body ===
            "Alice threw a 1 USDT 1v1 Duel challenge — join it from the CHALLENGES board.",
            cardsAfter[1] ? cardsAfter[1].body : "no second card");
    } finally {
        resetChatNotifier();
        server.close();
    }
}

// ---- B: the formatter ----

section("B formatter");

{
    check("B1 bracket names its size",
        formatChallengeChatLine(
            { category: "BRACKET", entryFeeUnits: 5 * U, size: 8 },
            "Bob") ===
        "Bob threw a 5 USDT 8-player Bracket Cup challenge — join it from the CHALLENGES board.");
    check("B2 filled event reads as a start",
        formatChallengeChatLine(
            { category: "KING", entryFeeUnits: 2 * U }, "Carol", "filled") ===
        "Carol's King of the Table challenge filled — table is ready.");
    check("B3 a long name is capped, the line stays short",
        formatChallengeChatLine(
            { category: "DUEL", entryFeeUnits: 1 * U },
            "x".repeat(100)).length <= 200);
}

// ---- C: join that fills posts; join that does not, does not ----

section("C fill posts, plain join does not");

{
    const s = setup();
    const alice = identity("alice", "Alice");
    const bob = identity("bob", "Bob");
    s.chatStore.account(alice.userId,
        { ageMs: 30 * DAY, matchesPlayed: 20, username: "Alice" });
    s.chatStore.account(bob.userId,
        { ageMs: 30 * DAY, matchesPlayed: 20, username: "Bob" });
    seedPlayer(s, alice);
    seedPlayer(s, bob);
    const { server, base } = await serve(s.app);
    try {
        const created = await post(base, alice, "/api/challenges", {
            category: "PRACTICE", entryFeeUnits: 0, size: null
        });
        const id = created.body.challenge.id;
        const beforeJoin = challengeCards(s.chatStore).length;
        const joined = await post(base, bob, `/api/challenges/${id}/join`);
        check("C1 join fills the duel and starts it",
            joined.status === 200 && joined.body.success === true &&
            joined.body.started === true,
            JSON.stringify(joined.body));
        const afterFill = challengeCards(s.chatStore);
        check("C2 the fill posts a table-ready card",
            afterFill.length === beforeJoin + 1 &&
            afterFill[afterFill.length - 1].body ===
            "Alice's Practice challenge filled — table is ready.",
            afterFill[afterFill.length - 1]
                ? afterFill[afterFill.length - 1].body : "no card");

        const cup = await post(base, alice, "/api/challenges", {
            category: "BRACKET", entryFeeUnits: 1 * U, size: 4
        });
        const cupCards = challengeCards(s.chatStore).length;
        const joinedCup = await post(base, bob,
            `/api/challenges/${cup.body.challenge.id}/join`);
        check("C3 second seat in a 4-cup joins without filling",
            joinedCup.status === 200 && joinedCup.body.success === true &&
            joinedCup.body.started === false,
            JSON.stringify(joinedCup.body));
        check("C4 no extra card for a join that does not fill",
            challengeCards(s.chatStore).length === cupCards);
    } finally {
        server.close();
    }
}

// ---- D: refusals keep their reason and post no card ----

section("D refusals keep their reason");

{
    const s = setup();
    const carol = identity("carol", "Carol");
    const dave = identity("dave", "Dave");
    s.chatStore.account(carol.userId,
        { ageMs: 30 * DAY, matchesPlayed: 20, username: "Carol" });
    s.chatStore.account(dave.userId,
        { ageMs: 30 * DAY, matchesPlayed: 20, username: "Dave" });
    seedPlayer(s, carol);
    seedPlayer(s, dave, { available: 0 });
    const { server, base } = await serve(s.app);
    try {
        for (let i = 0; i < 3; i += 1) {
            await post(base, carol, "/api/challenges", {
                category: "PRACTICE", entryFeeUnits: 0, size: null
            });
        }
        const cardsBefore = challengeCards(s.chatStore).length;
        check("D0 three open challenges posted three cards",
            cardsBefore === 3, `cards=${cardsBefore}`);
        const fourth = await post(base, carol, "/api/challenges", {
            category: "PRACTICE", entryFeeUnits: 0, size: null
        });
        check("D1 fourth open challenge refuses TOO_MANY_OPEN",
            fourth.status === 409 && fourth.body.error === "TOO_MANY_OPEN",
            JSON.stringify(fourth.body));
        check("D2 the refused post leaves no card",
            challengeCards(s.chatStore).length === cardsBefore);

        const broke = await post(base, dave, "/api/challenges", {
            category: "DUEL", entryFeeUnits: 5 * U, size: null
        });
        check("D3 no-balance creator refuses INSUFFICIENT_FUNDS",
            broke.status === 402 &&
            broke.body.error === "INSUFFICIENT_FUNDS",
            JSON.stringify(broke.body));
        check("D4 the refused paid post leaves no card",
            challengeCards(s.chatStore).length === cardsBefore);
    } finally {
        server.close();
    }
}

// ---- E: server speech, not player speech ----

section("E server speech");

{
    const s = setup();
    const newbie = identity("newbie", "Newbie");
    const dickson = identity("dickson", "Dickson");
    // Brand new: one hour old, zero matches played. A player
    // post of kind 'challenge' would be refused NEW_ACCOUNT;
    // the server's own card must still appear.
    s.chatStore.account(newbie.userId,
        { ageMs: HOUR, matchesPlayed: 0, username: "Newbie" });
    s.chatStore.account(dickson.userId,
        { ageMs: 30 * DAY, matchesPlayed: 20, username: "Dickson" });
    seedPlayer(s, newbie);
    seedPlayer(s, dickson);
    const { server, base } = await serve(s.app);
    try {
        await post(base, newbie, "/api/challenges", {
            category: "PRACTICE", entryFeeUnits: 0, size: null
        });
        const cards = challengeCards(s.chatStore);
        check("E1 a brand-new account still gets its card",
            cards.length === 1 &&
            cards[0].body ===
            "Newbie threw a free Practice challenge — join it from the CHALLENGES board.",
            cards[0] ? cards[0].body : "no card");

        await post(base, dickson, "/api/challenges", {
            category: "PRACTICE", entryFeeUnits: 0, size: null
        });
        const cardsAfter = challengeCards(s.chatStore);
        check("E2 a name that trips a content rule falls back",
            cardsAfter.length === 2 &&
            cardsAfter[1].username === "A player" &&
            cardsAfter[1].body ===
            "A player threw a free Practice challenge — join it from the CHALLENGES board.",
            cardsAfter[1]
                ? `${cardsAfter[1].username} / ${cardsAfter[1].body}`
                : "no card");
    } finally {
        server.close();
    }
}

// ---- F: the challenge-a-friend entry ----

section("F challenge-a-friend entry");

{
    const s = setup();
    const alice = identity("alice", "Alice");
    s.chatStore.account(alice.userId,
        { ageMs: 30 * DAY, matchesPlayed: 20, username: "Alice" });
    seedPlayer(s, alice);
    const { server, base } = await serve(s.app);
    try {
        // Exactly what the result screen sends: a free
        // Practice duel, no amount chosen.
        const entry = await post(base, alice, "/api/challenges", {
            category: "PRACTICE", entryFeeUnits: 0, size: null
        });
        check("F1 the entry creates",
            entry.status === 200 && entry.body.success === true &&
            entry.body.challenge.category === "PRACTICE" &&
            entry.body.challenge.entryFeeUnits === 0,
            JSON.stringify(entry.body));
        check("F2 the entry posts its card",
            challengeCards(s.chatStore).length === 1);
        for (let i = 0; i < 2; i += 1) {
            await post(base, alice, "/api/challenges", {
                category: "PRACTICE", entryFeeUnits: 0, size: null
            });
        }
        const refused = await post(base, alice, "/api/challenges", {
            category: "PRACTICE", entryFeeUnits: 0, size: null
        });
        check("F3 at the open limit the entry refuses with reason",
            refused.status === 409 &&
            refused.body.error === "TOO_MANY_OPEN",
            JSON.stringify(refused.body));
    } finally {
        server.close();
    }
}

// ---- G: the hook is optional, auth still stands ----

section("G hook optional, auth stands");

{
    const s = setup();
    const alice = identity("alice", "Alice");
    seedPlayer(s, alice);
    const bare = express();
    bare.use(express.json());
    bare.use("/api/challenges",
        createChallengeRouter({ service: s.challengeService }));
    const { server, base } = await serve(bare);
    try {
        const created = await post(base, alice, "/api/challenges", {
            category: "PRACTICE", entryFeeUnits: 0, size: null
        });
        check("G1 no chat service: the create still works",
            created.status === 200 && created.body.success === true,
            JSON.stringify(created.body));
        check("G2 no chat service: no card, no crash",
            challengeCards(s.chatStore).length === 0);
        const anon = await fetch(`${base}/api/challenges`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                category: "PRACTICE", entryFeeUnits: 0, size: null
            })
        });
        check("G3 no token: still 401",
            anon.status === 401);
    } finally {
        server.close();
    }
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
