// ============================================================
// GLOBAL CHAT SERVICE (2026-12-12, Phase 1)
// ============================================================
//
// ChatService against an in-memory store with the same shape
// as PostgresChatStore, so the rate limits, mutes, history
// and content rules are tested without a database. The
// production store's SQL is pinned separately by the
// migration check at the bottom (the file must exist and
// define both tables).
//
//   A  a valid message is stored and returned in the public
//      shape - a name, never a user id
//   B  content rules: length, empty, links, wallet addresses,
//      USDT offers, profanity
//   C  rate limits: 1 / 3 sec, 5 / minute, slow mode 1 / 10s
//   D  mutes: a violation mutes 1 minute, the next doubles,
//      and a muted player's message never reaches the store
//   E  new accounts: 10 / hour, by age OR by matches played
//   F  duplicates: the same text 3 times in a row is blocked
//   G  history: last 50 only, older than 24h pruned
//   H  kinds: a new account cannot post a challenge;
//      a system line is server-only
//
// The clock is injected (nowMs), so no test waits out a mute.
//
// Run: node server/tests/ChatServiceTest.js

import { readFileSync } from "node:fs";

import ChatService, {
    CHAT_MAX_BODY,
    CHAT_HISTORY_LIMIT
} from "../services/ChatService.js";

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

console.log("\nGLOBAL CHAT SERVICE\n");

// ---- in-memory store, same shape as PostgresChatStore ----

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

    /** Direct insert for the retention check: an old row. */
    insertOld({ userId, username, body, ageMs }) {
        const row = {
            id: `m${++this.seq}`,
            user_id: userId,
            username,
            body,
            kind: "message",
            created_at: new Date(Date.now() - ageMs)
        };
        this.messages.push(row);
        return row;
    }

    async listRecent(limit) {
        const cutoff = Date.now() - 24 * 60 * 60 * 1000;
        const num = (row) => Number(row.id.slice(1));
        return this.messages
            .filter((m) => m.created_at.getTime() > cutoff)
            .slice()
            .sort((a, b) => b.created_at - a.created_at ||
                (num(b) - num(a)))
            .slice(0, limit)
            .reverse();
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

function setup() {
    const store = new MemoryChatStore();
    const veteran = store.account("veteran", {
        ageMs: 30 * DAY, matchesPlayed: 20, username: "Veteran"
    });
    const newbie = store.account("newbie", {
        ageMs: HOUR, matchesPlayed: 0, username: "Newbie"
    });
    const newbiePlayed = store.account("newbie-played", {
        ageMs: HOUR, matchesPlayed: 5, username: "PlayedFive"
    });
    const oldFewMatches = store.account("old-few", {
        ageMs: 30 * DAY, matchesPlayed: 2, username: "OldFew"
    });
    return { store, service: new ChatService({ store }),
        veteran, newbie, newbiePlayed, oldFewMatches };
}

// ---- A: a valid message ----

section("A valid message");

{
    const { service, veteran } = setup();
    const now = Date.now();
    const result = await service.postMessage({
        userId: veteran, text: "Good luck everyone!", nowMs: now
    });
    check("A1 message accepted", result.ok === true);
    check("A2 public shape has no user id",
        result.message && !("userId" in result.message) &&
        !("user_id" in result.message));
    check("A3 public shape carries the name and body",
        result.message.username === "Veteran" &&
        result.message.body === "Good luck everyone!" &&
        result.message.kind === "message");
    const history = await service.listRecent();
    check("A4 history holds it",
        history.messages.length === 1 &&
        history.messages[0].body === "Good luck everyone!");
    check("A5 slow mode off by default", history.slowMode === false);
}

// ---- B: content rules ----

section("B content rules");

{
    const { service, veteran } = setup();
    let now = Date.now();
    // 13 seconds apart: inside the 5/minute cap, so only the
    // content rule under test can refuse a post here.
    const post = (text) => service.postMessage({
        userId: veteran, text, nowMs: now += 13_000
    });

    check("B1 over 200 chars refused",
        (await post("x".repeat(CHAT_MAX_BODY + 1))).error ===
        "MESSAGE_TOO_LONG");
    check("B2 exactly 200 chars accepted",
        (await post("x".repeat(CHAT_MAX_BODY))).ok === true);
    check("B3 empty refused",
        (await post("   ")).error === "EMPTY_MESSAGE");
    check("B4 link refused",
        (await post("come see https://example.com")).error ===
        "LINKS_NOT_ALLOWED");
    check("B5 www link refused",
        (await post("see www.example.com")).error ===
        "LINKS_NOT_ALLOWED");
    check("B6 EVM wallet address refused",
        (await post("pay me 0x1234567890abcdef1234567890abcdef12345678")).error ===
        "WALLET_ADDRESS_NOT_ALLOWED");
    check("B7 USDT offer refused",
        (await post("sell 10 USDT cheap, DM me")).error ===
        "PAYMENT_OFFER_NOT_ALLOWED");
    check("B8 bare USDT mention allowed",
        (await post("I won 5 USDT today")).ok === true);
    check("B9 profanity refused",
        (await post("you fucking cheat")).error === "PROFANITY");
    check("B10 unknown player refused",
        (await service.postMessage({
            userId: "ghost", text: "hello", nowMs: now += 4000
        })).error === "PLAYER_NOT_FOUND");
}

// ---- C: rate limits ----

section("C rate limits");

{
    const { service, veteran } = setup();
    const now = Date.now();
    const first = await service.postMessage({
        userId: veteran, text: "one", nowMs: now
    });
    check("C1 first message accepted", first.ok === true);
    const fast = await service.postMessage({
        userId: veteran, text: "two", nowMs: now + 1000
    });
    check("C2 second message inside 3s refused",
        fast.error === "RATE_LIMITED");
    check("C3 violation mutes for 60s",
        fast.retryAfterMs === 60_000);
    // The mute from C2 is still running at +4s: the refusal
    // is MUTED now, not another rate-limit verdict.
    const muted = await service.postMessage({
        userId: veteran, text: "three", nowMs: now + 4000
    });
    check("C4 while muted the refusal is MUTED",
        muted.error === "MUTED");
    const ok = await service.postMessage({
        userId: veteran, text: "four", nowMs: now + 61_000
    });
    check("C5 after the mute expires it is accepted", ok.ok === true);
}

section("C slow mode");

{
    const { service, veteran } = setup();
    service.setSlowMode(true);
    const now = Date.now();
    check("C6 slow mode on",
        (await service.listRecent()).slowMode === true);
    check("C7 first message accepted",
        (await service.postMessage({
            userId: veteran, text: "one", nowMs: now
        })).ok === true);
    check("C8 second message inside 10s refused",
        (await service.postMessage({
            userId: veteran, text: "two", nowMs: now + 5000
        })).error === "RATE_LIMITED");
    // The C8 violation muted for 60s, so "after the 10s gap"
    // is still inside the mute: the first acceptable moment
    // is after the mute expires at now + 65s.
    check("C9 after the mute expires it is accepted",
        (await service.postMessage({
            userId: veteran, text: "three", nowMs: now + 66_000
        })).ok === true);
    service.setSlowMode(false);
}

// ---- D: mutes ----

section("D mutes");

{
    const { service, veteran, store } = setup();
    const now = Date.now();
    await service.postMessage({ userId: veteran, text: "one", nowMs: now });
    const violation = await service.postMessage({
        userId: veteran, text: "two", nowMs: now + 1000
    });
    check("D1 violation refused and muted",
        violation.error === "RATE_LIMITED" &&
        violation.retryAfterMs === 60_000);
    const muted = await service.postMessage({
        userId: veteran, text: "three", nowMs: now + 2000
    });
    check("D2 while muted the refusal is MUTED",
        muted.error === "MUTED" && muted.retryAfterMs > 0);
    const history = await service.listRecent();
    check("D3 a muted message never reaches the store",
        history.messages.length === 1);
    // First mute expires at now + 60s; violate again at +61s.
    const after = await service.postMessage({
        userId: veteran, text: "four", nowMs: now + 61_000
    });
    check("D4 after the mute expires a message is accepted",
        after.ok === true);
    const second = await service.postMessage({
        userId: veteran, text: "five", nowMs: now + 62_000
    });
    check("D5 the second violation mutes twice as long",
        second.error === "RATE_LIMITED" &&
        second.retryAfterMs === 120_000);
    const mute = await store.getMute(veteran);
    check("D6 mute count persisted",
        mute && mute.mute_count === 2);
}

// ---- E: new accounts ----

section("E new accounts");

{
    const { service, newbie, newbiePlayed, oldFewMatches, veteran } = setup();
    let now = Date.now();

    // 10 messages, one a minute apart so the 5/minute cap
    // never fires: only the hourly new-account cap can.
    for (let i = 0; i < 10; i++) {
        const result = await service.postMessage({
            userId: newbie, text: `new ${i}`, nowMs: now
        });
        now += 65_000;
        check(`E1 new account message ${i + 1} of 10 accepted`,
            result.ok === true);
    }
    const eleventh = await service.postMessage({
        userId: newbie, text: "new 10", nowMs: now
    });
    check("E2 the 11th message in the hour is refused",
        eleventh.error === "NEW_ACCOUNT_LIMIT");

    // 5 matches played is not enough while the account is
    // under 3 days old: age alone makes it new.
    const played = await service.postMessage({
        userId: newbiePlayed, text: "played five", nowMs: now
    });
    check("E3 5 matches but 1 hour old is still a new account",
        played.ok === true);
    for (let i = 0; i < 9; i++) {
        await service.postMessage({
            userId: newbiePlayed, text: `p ${i}`, nowMs: now += 65_000
        });
    }
    check("E4 that account hits the hourly cap too",
        (await service.postMessage({
            userId: newbiePlayed, text: "p 10", nowMs: now += 65_000
        })).error === "NEW_ACCOUNT_LIMIT");

    // 30 days old but only 2 matches: matches alone make it new.
    const old = await service.postMessage({
        userId: oldFewMatches, text: "old few", nowMs: now
    });
    check("E5 30 days old but 2 matches is still a new account",
        old.ok === true);

    // A veteran has no hourly cap: 12 messages, one a minute.
    let veteranOk = true;
    for (let i = 0; i < 12; i++) {
        const result = await service.postMessage({
            userId: veteran, text: `vet ${i}`, nowMs: now
        });
        now += 65_000;
        veteranOk = veteranOk && result.ok === true;
    }
    check("E6 a veteran has no hourly cap", veteranOk);
}

// ---- F: duplicates ----

section("F duplicates");

{
    const { service, veteran } = setup();
    let now = Date.now();
    const post = (text) => service.postMessage({
        userId: veteran, text, nowMs: now += 4000
    });
    check("F1 first identical message accepted",
        (await post("gg")).ok === true);
    check("F2 second identical message accepted",
        (await post("gg")).ok === true);
    check("F3 third identical message in a row blocked",
        (await post("gg")).error === "DUPLICATE");
    check("F4 a different message resets the run",
        (await post("well played")).ok === true);
}

// ---- G: history ----

section("G history");

{
    const { service, veteran, store } = setup();
    let now = Date.now();
    // 60 messages, 13 seconds apart: inside the 5/minute
    // cap, so every one is accepted.
    for (let i = 1; i <= 60; i++) {
        await service.postMessage({
            userId: veteran, text: `msg ${i}`, nowMs: now
        });
        now += 13_000;
    }
    store.insertOld({
        userId: veteran, username: "Veteran",
        body: "yesterday", ageMs: 25 * HOUR
    });
    const history = await service.listRecent();
    check("G1 history is capped at the last 50",
        history.messages.length === CHAT_HISTORY_LIMIT,
        `got ${history.messages.length}`);
    check("G2 the oldest kept is message 11",
        history.messages[0].body === "msg 11");
    check("G3 the newest kept is message 60",
        history.messages[history.messages.length - 1].body === "msg 60");
    check("G4 a 25-hour-old message is pruned, not listed",
        !history.messages.some((m) => m.body === "yesterday"));
    check("G5 history is oldest first",
        history.messages[0].createdAt <=
        history.messages[history.messages.length - 1].createdAt);
}

// ---- H: kinds ----

section("H kinds");

{
    const { service, veteran, newbie } = setup();
    const now = Date.now();
    check("H1 a new account cannot post a challenge",
        (await service.postMessage({
            userId: newbie, text: "fight me", kind: "challenge",
            nowMs: now
        })).error === "NEW_ACCOUNT");
    const challenge = await service.postMessage({
        userId: veteran, text: "1v1, 5 USDT, anyone?",
        kind: "challenge", nowMs: now + 4000
    });
    check("H2 a veteran can post a challenge",
        challenge.ok === true && challenge.message.kind === "challenge");
    check("H3 a player cannot post a system line",
        (await service.postMessage({
            userId: veteran, text: "I am the server",
            kind: "system", nowMs: now + 8000
        })).error === "INVALID_KIND");
    const system = await service.postSystemMessage("Match finished.");
    check("H4 the server can post a system line",
        system.kind === "system" && system.username === null);
    const history = await service.listRecent();
    check("H5 the system line is in the history",
        history.messages.some((m) => m.kind === "system"));
}

// ---- Migration: the tables exist on disk ----

section("Migration 051");

{
    const sql = readFileSync(
        new URL("../../database/migrations/051_global_chat.sql",
            import.meta.url),
        "utf8");
    check("M1 migration defines chat_messages",
        sql.includes("CREATE TABLE IF NOT EXISTS chat_messages"));
    check("M2 migration defines chat_mutes",
        sql.includes("CREATE TABLE IF NOT EXISTS chat_mutes"));
    check("M3 migration caps the body at 200 characters",
        sql.includes("BETWEEN 1 AND 200"));
    check("M4 migration indexes the recent read",
        sql.includes("idx_chat_messages_global_recent"));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
