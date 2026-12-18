// ============================================================
// CHAT MODERATION - reporting / blocking / admin mute
// (plan P5, 2026-12-13)
// ============================================================
//
// The last moderation piece of Global Chat:
//   * A  report: one per reporter per message, own messages
//        and server cards refused, auto-hide at exactly 3
//        distinct reporters, hidden messages absent from
//        listRecent and announced live as chat:messageHidden
//   * B  block: by username (never an id), per-viewer
//        server-side filtering in listRecent and in the live
//        socket announce, unblock restores
//   * C  admin mute: PLATFORM_ADMIN only, persisted in
//        chat_mutes, enforced on the REST and the socket post
//        path alike (both call ChatService.postMessage), and
//        it expires
//   * D  real Postgres (scratch, disposable): migration 055
//        applied, the same flows end to end through
//        PostgresChatStore
//   * R  the /api/chat routes: report, blocks, admin mute /
//        unmute, 401 without a token, 403 for a non-admin
//   * H  the notifier's per-socket block filter, with its
//        broadcast fallback
//   * S  source: server.js wires the block check, the socket
//        handler passes viewer + author
//   * F  listRecent returns a full page of VISIBLE rows
//        despite blocks (Step 173, 2026-12-18): bounded
//        over-fetch, ordering, cards, all-blocked and cap
//        edges; the same on Postgres (D21-D25)
//   * E  the public shape never carries a user id, a wallet
//        figure or a secret - in any response, including the
//        block list and the report response
//
// The DB section skips cleanly without a disposable database;
// the run then reports memory + route only, with a prominent
// note that the Postgres claims are NOT verified by it.
//
// Run: node server/tests/ChatModerationTest.js
//      npm test -- --filter=ChatModeration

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

console.log("\nCHAT MODERATION\n");

const NOW = 1_700_000_000_000;

// A row must never carry one of these, whatever the payload.
const FORBIDDEN_KEYS =
    ["skillPoint", "hiddenPoint", "skill_point", "hidden_point",
        "balance", "available", "locked", "wallet", "payout",
        "entryFee", "secret", "token", "password",
        "userId", "user_id", "blockerId", "blockedId",
        "reporterId", "reporter_id"];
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
            "database was available. The memory section above is " +
            "the only evidence in this run; the Postgres claims " +
            "(migration 055, report / block / admin-mute flows on " +
            "Postgres) are NOT verified by it.\n");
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
    default: ChatService,
    PostgresChatStore,
    CHAT_REPORT_AUTO_HIDE,
    CHAT_HISTORY_LIMIT,
    CHAT_HISTORY_OVERFETCH_MULTIPLIER
} = await import("../services/ChatService.js");
const {
    bind: bindChatNotifier,
    reset: resetChatNotifier,
    setViewerBlockCheck,
    announceChatMessage,
    announceMessageHidden
} = await import("../net/chatNotifier.js");
const { createChatRouter } =
    await import("../routes/chat.routes.js");

pool = await scratchPool(scratch);

// ============================================================
// MEMORY STORE - same shape as PostgresChatStore, extended
// with the moderation methods
// ============================================================

class MemoryChatStore {

    constructor() {
        this.messages = [];
        this.mutes = new Map();
        this.accounts = new Map();
        this.reports = [];
        this.blocks = new Set();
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

    async getAccountByUsername(username) {
        if (typeof username !== "string" || username.trim() === "") {
            return null;
        }
        const lower = username.trim().toLowerCase();
        for (const [id, account] of this.accounts) {
            if (account.username.toLowerCase() === lower) {
                return { id, username: account.username };
            }
        }
        return null;
    }

    async insertMessage({ userId, username, body, kind }) {
        const row = {
            id: `m${++this.seq}`,
            user_id: userId,
            username,
            body,
            kind,
            hidden_at: null,
            created_at: new Date()
        };
        this.messages.push(row);
        return row;
    }

    async getMessage(messageId) {
        return this.messages.find((m) => m.id === messageId) || null;
    }

    async listRecent(limit) {
        const cutoff = Date.now() - 24 * 60 * 60 * 1000;
        const num = (row) => Number(row.id.slice(1));
        return this.messages
            .filter((m) => m.created_at.getTime() > cutoff &&
                !m.hidden_at)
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

    async insertReport({ messageId, reporterId, reason }) {
        const existing = this.reports.some(
            (r) => r.message_id === messageId &&
                r.reporter_id === reporterId);
        if (existing) {
            return {
                created: false,
                reportCount: this.reports.filter(
                    (r) => r.message_id === messageId).length
            };
        }
        this.reports.push({
            message_id: messageId,
            reporter_id: reporterId,
            reason: reason || null,
            created_at: new Date()
        });
        return {
            created: true,
            reportCount: this.reports.filter(
                (r) => r.message_id === messageId).length
        };
    }

    async hideMessage(messageId) {
        const row = this.messages.find((m) => m.id === messageId);
        if (row && !row.hidden_at) {
            row.hidden_at = new Date();
        }
    }

    async isBlocked(blockerId, blockedId) {
        return this.blocks.has(`${blockerId}:${blockedId}`);
    }

    async blockUser(blockerId, blockedId) {
        const key = `${blockerId}:${blockedId}`;
        if (this.blocks.has(key)) {
            return false;
        }
        this.blocks.add(key);
        return true;
    }

    async unblockUser(blockerId, blockedId) {
        this.blocks.delete(`${blockerId}:${blockedId}`);
    }

    async listBlocks(blockerId) {
        const rows = [];
        for (const key of this.blocks) {
            const [blocker, blocked] = key.split(":");
            if (blocker !== blockerId) {
                continue;
            }
            const account = this.accounts.get(blocked);
            rows.push({
                username: account ? account.username : blocked,
                created_at: new Date()
            });
        }
        return rows;
    }

    async getBlockedAuthorIds(viewerId) {
        const ids = [];
        for (const key of this.blocks) {
            const [blocker, blocked] = key.split(":");
            if (blocker === viewerId) {
                ids.push(blocked);
            }
        }
        return ids;
    }

}

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

function setup() {
    const store = new MemoryChatStore();
    const alice = store.account("alice", {
        ageMs: 30 * DAY, matchesPlayed: 20, username: "Alice"
    });
    const bob = store.account("bob", {
        ageMs: 30 * DAY, matchesPlayed: 20, username: "Bob"
    });
    const carol = store.account("carol", {
        ageMs: 30 * DAY, matchesPlayed: 20, username: "Carol"
    });
    const dave = store.account("dave", {
        ageMs: 30 * DAY, matchesPlayed: 20, username: "Dave"
    });
    return { store, service: new ChatService({ store }),
        alice, bob, carol, dave };
}

// Post as a veteran, 4 seconds apart so the rate limit never
// fires; returns the accepted post result.
async function postAs(service, userId, text, now) {
    return service.postMessage({ userId, text, nowMs: now });
}

// ============================================================
// A - REPORT (memory)
// ============================================================

section("A report");

{
    const { service, alice, bob, carol, dave } = setup();
    let now = NOW;
    const posted = await postAs(service, alice, "hello chat", now);
    check("A1 a veteran's message posts",
        posted.ok === true, JSON.stringify(posted));
    const id = posted.message.id;

    const own = await service.reportMessage({
        reporterId: alice, messageId: id, nowMs: now += 1000
    });
    check("A2 reporting your own message is refused",
        own.ok === false && own.error === "CANNOT_REPORT_OWN",
        JSON.stringify(own));

    const first = await service.reportMessage({
        reporterId: bob, messageId: id, reason: "rude",
        nowMs: now += 1000
    });
    check("A3 the first report is accepted, not yet hidden",
        first.ok === true && first.reportCount === 1 &&
        first.hidden === false && first.newlyHidden === false,
        JSON.stringify(first));

    const again = await service.reportMessage({
        reporterId: bob, messageId: id, nowMs: now += 1000
    });
    check("A4 the same reporter cannot report twice",
        again.ok === false && again.error === "ALREADY_REPORTED",
        JSON.stringify(again));

    const second = await service.reportMessage({
        reporterId: carol, messageId: id, nowMs: now += 1000
    });
    check("A5 two distinct reports still do not hide",
        second.ok === true && second.reportCount === 2 &&
        second.hidden === false,
        JSON.stringify(second));

    const visible = await service.listRecent();
    check("A6 at 2 reports the message is still listed",
        visible.messages.some((m) => m.id === id));

    const third = await service.reportMessage({
        reporterId: dave, messageId: id, nowMs: now += 1000
    });
    check("A7 the third distinct report hides it",
        third.ok === true && third.reportCount === 3 &&
        third.hidden === true && third.newlyHidden === true,
        JSON.stringify(third));

    const after = await service.listRecent();
    check("A8 a hidden message is absent from listRecent",
        !after.messages.some((m) => m.id === id));

    const ghost = await service.reportMessage({
        reporterId: bob, messageId: "m-nope", nowMs: now += 1000
    });
    check("A9 reporting a missing message is 404-shaped",
        ghost.ok === false && ghost.error === "MESSAGE_NOT_FOUND",
        JSON.stringify(ghost));

    const system = await service.postSystemMessage("Slow mode is on.");
    const sysReport = await service.reportMessage({
        reporterId: bob, messageId: system.id, nowMs: now += 1000
    });
    check("A10 a system line cannot be reported",
        sysReport.ok === false && sysReport.error === "CANNOT_REPORT",
        JSON.stringify(sysReport));

    const card = await service.postChallengeMessage({
        userId: alice,
        challenge: { category: "DUEL", entryFeeUnits: 2_000_000 }
    });
    const cardReport = await service.reportMessage({
        reporterId: bob, messageId: card.message.id,
        nowMs: now += 1000
    });
    check("A11 a challenge card cannot be reported",
        cardReport.ok === false &&
        cardReport.error === "CANNOT_REPORT",
        JSON.stringify(cardReport));

    const longReason = await service.reportMessage({
        reporterId: bob, messageId: card.message.id,
        reason: "x".repeat(201), nowMs: now += 1000
    });
    check("A12 a reason over 200 chars is refused before lookup",
        longReason.ok === false && longReason.error === "INVALID_REASON",
        JSON.stringify(longReason));

    check("A13 the auto-hide threshold is 3",
        CHAT_REPORT_AUTO_HIDE === 3);
}

// ============================================================
// B - BLOCK (memory)
// ============================================================

section("B block");

{
    const { service, alice, bob, carol } = setup();
    let now = NOW;
    const a1 = await postAs(service, alice, "alice one", now);
    now += 4000;
    const a2 = await postAs(service, alice, "alice two", now);
    now += 4000;
    const c1 = await postAs(service, carol, "carol one", now);
    check("B1 three messages post",
        a1.ok === true && a2.ok === true && c1.ok === true);

    const self = await service.blockUser({
        blockerId: bob, username: "Bob"
    });
    check("B2 blocking yourself is refused",
        self.ok === false && self.error === "CANNOT_BLOCK_SELF",
        JSON.stringify(self));

    const ghost = await service.blockUser({
        blockerId: bob, username: "Nobody"
    });
    check("B3 blocking an unknown player is refused",
        ghost.ok === false && ghost.error === "PLAYER_NOT_FOUND",
        JSON.stringify(ghost));

    const blocked = await service.blockUser({
        blockerId: bob, username: "alice"
    });
    check("B4 block by username is case-insensitive",
        blocked.ok === true && blocked.blocked === true &&
        blocked.alreadyBlocked === false &&
        blocked.username === "Alice",
        JSON.stringify(blocked));

    const twice = await service.blockUser({
        blockerId: bob, username: "Alice"
    });
    check("B5 blocking twice is a no-op success",
        twice.ok === true && twice.alreadyBlocked === true,
        JSON.stringify(twice));

    const bobHistory = await service.listRecent({ viewerId: bob });
    check("B6 the blocker no longer sees the author's messages",
        !bobHistory.messages.some((m) => m.username === "Alice") &&
        bobHistory.messages.some((m) => m.username === "Carol"),
        JSON.stringify(bobHistory.messages.map((m) => m.username)));

    const carolHistory = await service.listRecent({ viewerId: carol });
    check("B7 blocking hides for the blocker only, not others",
        carolHistory.messages.some((m) => m.username === "Alice"),
        JSON.stringify(carolHistory.messages.map((m) => m.username)));

    const anonHistory = await service.listRecent();
    check("B8 without a viewer nothing is block-filtered",
        anonHistory.messages.some((m) => m.username === "Alice"));

    const list = await service.listBlocks(bob);
    check("B9 the block list names usernames only",
        list.blocks.length === 1 &&
        list.blocks[0].username === "Alice" &&
        !hasForbiddenKey(list),
        JSON.stringify(list));

    check("B10 isBlocked agrees, both directions",
        (await service.isBlocked(bob, alice)) === true &&
        (await service.isBlocked(alice, bob)) === false &&
        (await service.isBlocked(bob, bob)) === false);

    const unblocked = await service.unblockUser({
        blockerId: bob, username: "ALICE"
    });
    check("B11 unblock by username is case-insensitive",
        unblocked.ok === true && unblocked.blocked === false,
        JSON.stringify(unblocked));

    const restored = await service.listRecent({ viewerId: bob });
    check("B12 unblock restores the author's messages",
        restored.messages.some((m) => m.username === "Alice"));

    const empty = await service.listBlocks(bob);
    check("B13 the block list is empty after unblock",
        empty.blocks.length === 0);

    // A challenge card from a blocked author is still listed:
    // it is server speech about a public board, not the
    // author's speech, and its row carries no author id.
    await service.blockUser({ blockerId: bob, username: "Alice" });
    const card = await service.postChallengeMessage({
        userId: alice,
        challenge: { category: "DUEL", entryFeeUnits: 2_000_000 }
    });
    const blockedHistory = await service.listRecent({ viewerId: bob });
    check("B14 a blocked author's challenge card still shows",
        card.ok === true &&
        blockedHistory.messages.some((m) => m.id === card.message.id),
        JSON.stringify(blockedHistory.messages.map((m) => m.kind)));
}

// ============================================================
// F - FULL VISIBLE PAGE DESPITE BLOCKS (memory, Step 173)
// ============================================================
//
// The defect: listRecent fetched exactly `limit` rows and
// THEN dropped blocked authors, so blocking a frequent
// poster shrank the page even with older visible rows
// behind it. Bulk rows go in through the store directly
// (the rate limit is postMessage's, not the history read's).

section("F full visible page despite blocks");

{
    const { service, alice, bob, carol, store } = setup();
    for (let i = 1; i <= 60; i += 1) {
        await store.insertMessage({
            userId: carol, username: "Carol",
            body: `visible ${i}`, kind: "message"
        });
    }
    const card = await service.postChallengeMessage({
        userId: alice,
        challenge: { category: "DUEL", entryFeeUnits: 2_000_000 }
    });
    for (let i = 1; i <= 40; i += 1) {
        await store.insertMessage({
            userId: alice, username: "Alice",
            body: `blocked ${i}`, kind: "message"
        });
    }
    await service.blockUser({ blockerId: bob, username: "Alice" });

    const bobHistory = await service.listRecent({ viewerId: bob });
    const bobBodies = bobHistory.messages.map((m) => m.body);
    // The challenge card carries Alice's display name (server
    // speech, F2) - what must be absent is her own speech.
    check("F1 blocker still gets a full page of visible rows",
        bobHistory.messages.length === CHAT_HISTORY_LIMIT &&
        !bobHistory.messages.some(
            (m) => m.kind === "message" &&
                m.username === "Alice") &&
        !bobBodies.some((b) => b.startsWith("blocked")),
        `len=${bobHistory.messages.length}`);
    check("F2 ordering preserved, oldest first, card last",
        bobBodies[0] === "visible 12" &&
        bobBodies[48] === "visible 60" &&
        bobHistory.messages[49].kind === "challenge" &&
        bobHistory.messages[49].id === card.message.id,
        bobBodies.slice(0, 2).join("|") + " ... " +
            bobBodies.slice(-2).join("|"));
    check("F3 the full page carries no user id",
        !hasForbiddenKey(bobHistory));

    const small = await service.listRecent(
        { viewerId: bob, limit: 5 });
    check("F4 a smaller limit is a full visible page too",
        small.messages.length === 5 &&
        small.messages[0].body === "visible 57" &&
        small.messages[4].kind === "challenge",
        small.messages.map((m) => m.body).join("|"));

    // Unblocked viewer: exactly the old behaviour - the
    // newest 50 rows, blocked author included.
    const carolHistory = await service.listRecent(
        { viewerId: carol });
    check("F5 unblocked viewer unchanged (newest 50 rows)",
        carolHistory.messages.length === CHAT_HISTORY_LIMIT &&
        carolHistory.messages.filter(
            (m) => m.body.startsWith("blocked")).length === 40 &&
        carolHistory.messages[49].body === "blocked 40" &&
        carolHistory.messages[0].body === "visible 52",
        carolHistory.messages.map((m) => m.body)
            .slice(0, 2).join("|"));

    // Hidden rows stay excluded AND do not shrink the page:
    // hiding the newest visible row pulls one older row in.
    const newestVisible = store.messages.find(
        (m) => m.body === "visible 60");
    await store.hideMessage(newestVisible.id);
    const afterHide = await service.listRecent({ viewerId: bob });
    check("F6 hidden row absent, page still full",
        afterHide.messages.length === CHAT_HISTORY_LIMIT &&
        !afterHide.messages.some((m) => m.body === "visible 60") &&
        afterHide.messages[0].body === "visible 11",
        `len=${afterHide.messages.length} first=` +
            afterHide.messages[0]?.body);
}

{
    // All-blocked edge: empty page, no error, and the
    // over-fetch stops when the store runs out.
    const { service, alice, bob, store } = setup();
    for (let i = 1; i <= 80; i += 1) {
        await store.insertMessage({
            userId: alice, username: "Alice",
            body: `only ${i}`, kind: "message"
        });
    }
    await service.blockUser({ blockerId: bob, username: "Alice" });
    const fetches = [];
    const realList = store.listRecent.bind(store);
    store.listRecent = async (limit) => {
        fetches.push(limit);
        return realList(limit);
    };
    const history = await service.listRecent({ viewerId: bob });
    check("F7 all-blocked history is empty, not an error",
        history.messages.length === 0);
    check("F8 over-fetch stops at exhaustion (50 then 100)",
        fetches.join(",") === "50,100", fetches.join(","));
}

{
    // Cap edge: more blocked rows than the bounded scan
    // covers. The page may be short - that is the stated
    // bound - but fetches never exceed the cap.
    const { service, alice, bob, carol, store } = setup();
    for (let i = 1; i <= 60; i += 1) {
        await store.insertMessage({
            userId: carol, username: "Carol",
            body: `deep visible ${i}`, kind: "message"
        });
    }
    for (let i = 1; i <= 600; i += 1) {
        await store.insertMessage({
            userId: alice, username: "Alice",
            body: `flood ${i}`, kind: "message"
        });
    }
    await service.blockUser({ blockerId: bob, username: "Alice" });
    const fetches = [];
    const realList = store.listRecent.bind(store);
    store.listRecent = async (limit) => {
        fetches.push(limit);
        return realList(limit);
    };
    const history = await service.listRecent({ viewerId: bob });
    const cap = CHAT_HISTORY_LIMIT *
        CHAT_HISTORY_OVERFETCH_MULTIPLIER;
    check("F9 fetches are bounded by the cap, doubling to it",
        fetches.join(",") === "50,100,200,400,500" &&
        Math.max(...fetches) === cap,
        fetches.join(","));
    check("F10 past the cap the page is short, never wrong",
        history.messages.length === 0 &&
        !history.messages.some((m) => m.username === "Alice"));
    check("F11 the over-fetch multiplier is 10 (cap 500)",
        CHAT_HISTORY_OVERFETCH_MULTIPLIER === 10 && cap === 500);
}

// ============================================================
// C - ADMIN MUTE (memory)
// ============================================================

section("C admin mute");

{
    const { service, alice, bob, store } = setup();
    let now = NOW;

    const bad = await service.adminMute({
        userId: bob, minutes: 0, nowMs: now
    });
    check("C1 zero minutes is refused",
        bad.ok === false && bad.error === "INVALID_MUTE",
        JSON.stringify(bad));

    const tooLong = await service.adminMute({
        userId: bob, minutes: 1441, nowMs: now
    });
    check("C2 over a day is refused",
        tooLong.ok === false && tooLong.error === "INVALID_MUTE",
        JSON.stringify(tooLong));

    const ghost = await service.adminMute({
        userId: "ghost", minutes: 30, nowMs: now
    });
    check("C3 muting an unknown player is refused",
        ghost.ok === false && ghost.error === "PLAYER_NOT_FOUND",
        JSON.stringify(ghost));

    const muted = await service.adminMute({
        userId: bob, minutes: 60, nowMs: now
    });
    check("C4 an admin mute lands with a 60-minute expiry",
        muted.ok === true && muted.muteCount === 1 &&
        muted.mutedUntil ===
            new Date(now + 60 * 60_000).toISOString(),
        JSON.stringify(muted));

    // The post path is the same postMessage the REST route and
    // the socket handler both call: a muted player is refused
    // on either, with no second code path to drift.
    const refused = await service.postMessage({
        userId: bob, text: "can I still talk?", nowMs: now + 1000
    });
    check("C5 a muted player cannot post (the shared post path)",
        refused.ok === false && refused.error === "MUTED" &&
        refused.retryAfterMs === 60 * 60_000 - 1000,
        JSON.stringify(refused));

    const other = await service.postMessage({
        userId: alice, text: "still talking", nowMs: now + 1000
    });
    check("C6 the mute touches only the muted player",
        other.ok === true);

    const stored = await store.getMute(bob);
    check("C7 the mute persists in chat_mutes with count 1",
        stored && stored.mute_count === 1 &&
        new Date(stored.muted_until).getTime() === now + 60 * 60_000);

    const again = await service.adminMute({
        userId: bob, minutes: 30, nowMs: now + 2000
    });
    check("C8 a second admin mute climbs the count to 2",
        again.ok === true && again.muteCount === 2,
        JSON.stringify(again));

    const unmuted = await service.adminUnmute({
        userId: bob, nowMs: now + 3000
    });
    check("C9 unmute succeeds and keeps the count",
        unmuted.ok === true && unmuted.muted === false &&
        unmuted.muteCount === 2,
        JSON.stringify(unmuted));

    const free = await service.postMessage({
        userId: bob, text: "back again", nowMs: now + 4000
    });
    check("C10 after unmute the player can post again",
        free.ok === true, JSON.stringify(free));

    const repeat = await service.adminUnmute({
        userId: bob, nowMs: now + 5000
    });
    check("C11 unmuting a player who is not muted is a no-op",
        repeat.ok === true && repeat.muted === false,
        JSON.stringify(repeat));

    const ghostUnmute = await service.adminUnmute({
        userId: "ghost", nowMs: now + 6000
    });
    check("C12 unmuting an unknown player is refused",
        ghostUnmute.ok === false &&
        ghostUnmute.error === "PLAYER_NOT_FOUND",
        JSON.stringify(ghostUnmute));
}

// ============================================================
// E - PUBLIC SHAPE (memory)
// ============================================================

section("E public shape");

{
    const { service, alice, bob } = setup();
    let now = NOW;
    const posted = await postAs(service, alice, "shape check", now);
    const id = posted.message.id;
    check("E1 the posted message carries no user id",
        !hasForbiddenKey(posted.message),
        JSON.stringify(posted.message));
    const history = await service.listRecent({ viewerId: bob });
    check("E2 history carries no user id",
        !hasForbiddenKey(history),
        JSON.stringify(history).slice(0, 400));
    const reported = await service.reportMessage({
        reporterId: bob, messageId: id, nowMs: now += 1000
    });
    check("E3 the report response carries no id at all",
        !hasForbiddenKey(reported), JSON.stringify(reported));
    await service.blockUser({ blockerId: bob, username: "Alice" });
    const blocks = await service.listBlocks(bob);
    check("E4 the block list carries no user id",
        !hasForbiddenKey(blocks), JSON.stringify(blocks));
    const muted = await service.adminMute({
        userId: alice, minutes: 15, nowMs: now += 1000
    });
    check("E5 the admin mute response carries no user id",
        !hasForbiddenKey(muted), JSON.stringify(muted));
}

// ============================================================
// D - POSTGRES (scratch, disposable)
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
                 VALUES ($1, $2)`, [id, 10_000_000]);
            // A veteran: old enough and played enough that no
            // new-account gate can refuse a post here.
            // Wave24-A: level 5 clears the World-chat Level 3
            // gate (CHAT_WORLD_MIN_LEVEL) added 17 Dec 2026.
            await pool.query(
                `UPDATE users SET created_at =
                    NOW() - INTERVAL '30 days',
                    matches_played = 20, level = 5
                 WHERE id = $1`, [id]);
            return { id, username: rows[0].username };
        }

        section("database: migration 055 applied");

        {
            const applied = await pool.query(
                `SELECT COUNT(*)::int AS n FROM schema_migrations
                 WHERE name = '055_chat_moderation.sql'`);
            check("D1 migration 055 is recorded",
                applied.rows[0].n === 1);
            for (const table of ["chat_reports", "chat_blocks"]) {
                const found = await pool.query(
                    `SELECT COUNT(*)::int AS n
                     FROM information_schema.tables
                     WHERE table_schema = 'public'
                       AND table_name = $1`, [table]);
                check(`D2 the ${table} table exists`,
                    found.rows[0].n === 1);
            }
            const cols = await pool.query(
                `SELECT column_name FROM information_schema.columns
                 WHERE table_name = 'chat_messages'
                 ORDER BY column_name`);
            check("D3 chat_messages gained hidden_at",
                cols.rows.some((r) => r.column_name === "hidden_at"),
                cols.rows.map((r) => r.column_name).join());
            const reportCols = await pool.query(
                `SELECT column_name FROM information_schema.columns
                 WHERE table_name = 'chat_reports'
                 ORDER BY column_name`);
            check("D4 chat_reports has the planned columns",
                reportCols.rows.map((r) => r.column_name).join() ===
                "created_at,id,message_id,reason,reporter_id",
                reportCols.rows.map((r) => r.column_name).join());
            const blockCols = await pool.query(
                `SELECT column_name FROM information_schema.columns
                 WHERE table_name = 'chat_blocks'
                 ORDER BY column_name`);
            check("D5 chat_blocks has the planned columns",
                blockCols.rows.map((r) => r.column_name).join() ===
                "blocked_id,blocker_id,created_at",
                blockCols.rows.map((r) => r.column_name).join());
            const idx = await pool.query(
                `SELECT indexname FROM pg_indexes
                  WHERE schemaname = 'public'
                    AND tablename IN
                        ('chat_reports', 'chat_blocks',
                         'chat_messages')
                    AND indexname LIKE 'idx_chat%'`);
            const names = idx.rows.map((r) => r.indexname);
            check("D6 the three new indexes exist",
                ["idx_chat_reports_message",
                    "idx_chat_blocks_blocker",
                    "idx_chat_messages_visible_recent"]
                    .every((n) => names.includes(n)),
                JSON.stringify(names));
        }

        section("database: reports hide at 3 on Postgres");

        {
            const alice = await dbUser("cmalice");
            const bob = await dbUser("cmbob");
            const carol = await dbUser("cmcarol");
            const dave = await dbUser("cmdave");
            const store = new PostgresChatStore(pool);
            const service = new ChatService({ store });
            const base = Date.now();
            const posted = await service.postMessage({
                userId: alice.id, text: "postgres hello",
                nowMs: base
            });
            check("D7 the message posts on Postgres",
                posted.ok === true, JSON.stringify(posted));
            const id = posted.message.id;
            const r1 = await service.reportMessage({
                reporterId: bob.id, messageId: id, nowMs: base + 1000
            });
            const r2 = await service.reportMessage({
                reporterId: carol.id, messageId: id,
                nowMs: base + 2000
            });
            check("D8 two reports do not hide on Postgres",
                r1.ok === true && r2.ok === true &&
                r2.reportCount === 2 && r2.hidden === false,
                JSON.stringify(r2));
            const dup = await service.reportMessage({
                reporterId: bob.id, messageId: id, nowMs: base + 3000
            });
            check("D9 the unique index refuses a repeat report",
                dup.ok === false &&
                dup.error === "ALREADY_REPORTED",
                JSON.stringify(dup));
            const r3 = await service.reportMessage({
                reporterId: dave.id, messageId: id,
                nowMs: base + 4000
            });
            check("D10 the third report hides on Postgres",
                r3.ok === true && r3.hidden === true &&
                r3.newlyHidden === true,
                JSON.stringify(r3));
            const row = await pool.query(
                `SELECT hidden_at FROM chat_messages WHERE id = $1`,
                [id]);
            check("D11 hidden_at is set on the row",
                row.rows[0] && row.rows[0].hidden_at !== null);
            const history = await service.listRecent();
            check("D12 the hidden message is absent on Postgres",
                !history.messages.some((m) => m.id === id));
        }

        section("database: blocks filter per viewer on Postgres");

        {
            const alice = await dbUser("cm2alice");
            const bob = await dbUser("cm2bob");
            const carol = await dbUser("cm2carol");
            const store = new PostgresChatStore(pool);
            const service = new ChatService({ store });
            const base = Date.now();
            await service.postMessage({
                userId: alice.id, text: "block me please",
                nowMs: base
            });
            await service.postMessage({
                userId: carol.id, text: "carol here",
                nowMs: base + 4000
            });
            const blocked = await service.blockUser({
                blockerId: bob.id, username: carol.username
            });
            check("D13 block by username works on Postgres",
                blocked.ok === true &&
                blocked.username === carol.username,
                JSON.stringify(blocked));
            const bobHistory = await service.listRecent({
                viewerId: bob.id
            });
            check("D14 the blocker does not see the blocked author",
                !bobHistory.messages.some(
                    (m) => m.username === carol.username) &&
                bobHistory.messages.some(
                    (m) => m.username === alice.username));
            const aliceHistory = await service.listRecent({
                viewerId: alice.id
            });
            check("D15 others still see the blocked author",
                aliceHistory.messages.some(
                    (m) => m.username === carol.username));
            const unblocked = await service.unblockUser({
                blockerId: bob.id, username: carol.username
            });
            const restored = await service.listRecent({
                viewerId: bob.id
            });
            check("D16 unblock restores on Postgres",
                unblocked.ok === true &&
                restored.messages.some(
                    (m) => m.username === carol.username));
        }

        section("database: admin mute blocks posting on Postgres");

        {
            const alice = await dbUser("cm3alice");
            const bob = await dbUser("cm3bob");
            const store = new PostgresChatStore(pool);
            const service = new ChatService({ store });
            const base = Date.now();
            const muted = await service.adminMute({
                userId: bob.id, minutes: 30, nowMs: base
            });
            check("D17 admin mute stores on Postgres",
                muted.ok === true && muted.muteCount === 1,
                JSON.stringify(muted));
            const refused = await service.postMessage({
                userId: bob.id, text: "muted on postgres",
                nowMs: base + 1000
            });
            check("D18 the muted player cannot post on Postgres",
                refused.ok === false && refused.error === "MUTED",
                JSON.stringify(refused));
            const unmuted = await service.adminUnmute({
                userId: bob.id, nowMs: base + 2000
            });
            const free = await service.postMessage({
                userId: bob.id, text: "free again",
                nowMs: base + 3000
            });
            check("D19 unmute restores posting on Postgres",
                unmuted.ok === true && free.ok === true,
                JSON.stringify(free));
            const untouched = await service.postMessage({
                userId: alice.id, text: "unaffected",
                nowMs: base + 4000
            });
            check("D20 the mute never touched the other player",
                untouched.ok === true);
        }

        section("database: full visible page despite blocks " +
            "(Step 173)");

        {
            const alice = await dbUser("cm4alice");
            const bob = await dbUser("cm4bob");
            const carol = await dbUser("cm4carol");
            const store = new PostgresChatStore(pool);
            const service = new ChatService({ store });
            // Scratch DB, prior checks done: start from an
            // empty channel so the page arithmetic is exact.
            await pool.query(`DELETE FROM chat_messages`);
            await pool.query(
                `INSERT INTO chat_messages
                        (channel, user_id, username, body, kind,
                         created_at)
                 SELECT 'global', $1, $2, 'pg visible ' || g,
                        'message',
                        NOW() - ((200 - g) || ' seconds')::interval
                   FROM generate_series(1, 60) AS g`,
                [carol.id, carol.username]);
            await pool.query(
                `INSERT INTO chat_messages
                        (channel, user_id, username, body, kind,
                         created_at)
                 SELECT 'global', $1, $2, 'pg blocked ' || g,
                        'message',
                        NOW() - ((100 - g) || ' seconds')::interval
                   FROM generate_series(1, 40) AS g`,
                [alice.id, alice.username]);
            await service.blockUser({
                blockerId: bob.id, username: alice.username
            });
            const bobHistory = await service.listRecent({
                viewerId: bob.id
            });
            check("D21 blocker gets a full visible page on Postgres",
                bobHistory.messages.length ===
                    CHAT_HISTORY_LIMIT &&
                bobHistory.messages.every(
                    (m) => m.username === carol.username),
                `len=${bobHistory.messages.length}`);
            check("D22 Postgres ordering preserved, oldest first",
                bobHistory.messages[0].body === "pg visible 11" &&
                bobHistory.messages[49].body === "pg visible 60",
                bobHistory.messages[0]?.body + " ... " +
                    bobHistory.messages[49]?.body);
            check("D23 the Postgres page carries no user id",
                !hasForbiddenKey(bobHistory));
            const aliceHistory = await service.listRecent({
                viewerId: alice.id
            });
            check("D24 unblocked viewer unchanged on Postgres",
                aliceHistory.messages.length ===
                    CHAT_HISTORY_LIMIT &&
                aliceHistory.messages[0].body === "pg visible 51" &&
                aliceHistory.messages[49].body === "pg blocked 40",
                aliceHistory.messages[0]?.body + " ... " +
                    aliceHistory.messages[49]?.body);
            await pool.query(
                `UPDATE chat_messages SET hidden_at = NOW()
                  WHERE body = 'pg visible 60'`);
            const afterHide = await service.listRecent({
                viewerId: bob.id
            });
            check("D25 hidden row absent on Postgres, page full",
                afterHide.messages.length === CHAT_HISTORY_LIMIT &&
                !afterHide.messages.some(
                    (m) => m.body === "pg visible 60") &&
                afterHide.messages[0].body === "pg visible 10",
                `len=${afterHide.messages.length} first=` +
                    afterHide.messages[0]?.body);
        }

    } catch (error) {
        dbError = error;
    }

// ============================================================
// R - ROUTES (memory service, loopback HTTP)
// ============================================================

section("route: /api/chat moderation");

{
    const express = (await import("express")).default;
    const jwt = (await import("jsonwebtoken")).default;

    const ADMIN_ID = "00000000-0000-4000-8000-0000000000a1";
    const REGULAR_ID = "00000000-0000-4000-8000-0000000000a2";

    const store = new MemoryChatStore();
    store.account("alice", {
        ageMs: 30 * DAY, matchesPlayed: 20, username: "Alice"
    });
    store.account("bob", {
        ageMs: 30 * DAY, matchesPlayed: 20, username: "Bob"
    });
    store.account("carol", {
        ageMs: 30 * DAY, matchesPlayed: 20, username: "Carol"
    });
    store.account("dave", {
        ageMs: 30 * DAY, matchesPlayed: 20, username: "Dave"
    });
    store.account(ADMIN_ID, {
        ageMs: 30 * DAY, matchesPlayed: 20, username: "Admin"
    });
    store.account(REGULAR_ID, {
        ageMs: 30 * DAY, matchesPlayed: 20, username: "Regular"
    });
    const service = new ChatService({ store });

    // The admin guard reads user_authorities through this db:
    // only the admin id holds PLATFORM_ADMIN.
    const fakeAdminDb = {
        async query(sql, params) {
            return {
                rows: params && params[0] === ADMIN_ID
                    ? [{ "1": 1 }]
                    : []
            };
        }
    };
    const app = express();
    app.use(express.json());
    app.use("/api/chat",
        createChatRouter({ chatService: service, db: fakeAdminDb }));

    const tokenFor = (userId) => jwt.sign(
        { sub: userId, username: userId },
        process.env.ACCESS_TOKEN_SECRET,
        { expiresIn: "5m", issuer: "8ball-platform" });

    // Capture live announcements for the hide check.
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
    bindChatNotifier(fakeIo);

    const server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    try {
        const base = `http://127.0.0.1:${server.address().port}`;
        const auth = (id) =>
            ({ Authorization: `Bearer ${tokenFor(id)}` });
        const call = async (path, { method = "GET", id, body } = {}) => {
            const res = await fetch(`${base}${path}`, {
                method,
                headers: {
                    "Content-Type": "application/json",
                    ...(id ? auth(id) : {})
                },
                body: body ? JSON.stringify(body) : undefined
            });
            return { status: res.status, body: await res.json() };
        };

        const posted = await call("/api/chat/global",
            { method: "POST", id: "alice", body: { text: "route hello" } });
        check("R1 POST /global is 200 with the message",
            posted.status === 200 && posted.body.success === true &&
            posted.body.message.body === "route hello",
            JSON.stringify(posted.body).slice(0, 200));
        const id = posted.body.message.id;

        const denied = await call(
            `/api/chat/global/${id}/report`,
            { method: "POST", body: { reason: "rude" } });
        check("R2 no token is still 401",
            denied.status === 401);

        const own = await call(`/api/chat/global/${id}/report`,
            { method: "POST", id: "alice" });
        check("R3 reporting your own message is 400",
            own.status === 400 &&
            own.body.error === "CANNOT_REPORT_OWN",
            JSON.stringify(own.body));

        const first = await call(`/api/chat/global/${id}/report`,
            { method: "POST", id: "bob", body: { reason: "spam" } });
        check("R4 the first report is 200, count 1, not hidden",
            first.status === 200 && first.body.success === true &&
            first.body.reportCount === 1 && first.body.hidden === false,
            JSON.stringify(first.body));

        const dup = await call(`/api/chat/global/${id}/report`,
            { method: "POST", id: "bob" });
        check("R5 a repeat report is 409",
            dup.status === 409 &&
            dup.body.error === "ALREADY_REPORTED",
            JSON.stringify(dup.body));

        await call(`/api/chat/global/${id}/report`,
            { method: "POST", id: "carol" });
        const third = await call(`/api/chat/global/${id}/report`,
            { method: "POST", id: "dave" });
        check("R6 the third report hides, 200 with hidden true",
            third.status === 200 && third.body.reportCount === 3 &&
            third.body.hidden === true,
            JSON.stringify(third.body));
        check("R7 the hide is announced live as chat:messageHidden",
            emitted.some((e) => e.event === "chat:messageHidden" &&
                e.payload.id === id),
            JSON.stringify(emitted.map((e) => e.event)));
        check("R8 the report responses carry no user id",
            !hasForbiddenKey(first.body) && !hasForbiddenKey(third.body),
            JSON.stringify(third.body));

        const after = await call("/api/chat/global", { id: "alice" });
        check("R9 the hidden message is gone from GET /global",
            after.status === 200 &&
            !after.body.messages.some((m) => m.id === id));

        const ghost = await call(
            "/api/chat/global/m-nope/report",
            { method: "POST", id: "bob" });
        check("R10 reporting a missing message is 404",
            ghost.status === 404 &&
            ghost.body.error === "MESSAGE_NOT_FOUND",
            JSON.stringify(ghost.body));

        const blockSelf = await call("/api/chat/blocks",
            { method: "POST", id: "bob", body: { username: "Bob" } });
        check("R11 blocking yourself is 400",
            blockSelf.status === 400 &&
            blockSelf.body.error === "CANNOT_BLOCK_SELF",
            JSON.stringify(blockSelf.body));

        const blocked = await call("/api/chat/blocks",
            { method: "POST", id: "bob", body: { username: "Carol" } });
        check("R12 block by username is 200",
            blocked.status === 200 && blocked.body.success === true &&
            blocked.body.blocked === true &&
            blocked.body.username === "Carol",
            JSON.stringify(blocked.body));

        const listed = await call("/api/chat/blocks", { id: "bob" });
        check("R13 GET /blocks lists usernames only",
            listed.status === 200 && listed.body.blocks.length === 1 &&
            listed.body.blocks[0].username === "Carol" &&
            !hasForbiddenKey(listed.body),
            JSON.stringify(listed.body));

        const carolPosted = await call("/api/chat/global",
            { method: "POST", id: "carol", body: { text: "carol route" } });
        const bobHistory = await call("/api/chat/global", { id: "bob" });
        check("R14 the blocker does not see the blocked author",
            carolPosted.status === 200 &&
            !bobHistory.body.messages.some(
                (m) => m.username === "Carol"));
        const aliceHistory = await call("/api/chat/global",
            { id: "alice" });
        check("R15 others still see the blocked author",
            aliceHistory.body.messages.some(
                (m) => m.username === "Carol"));

        const unblocked = await call("/api/chat/blocks/Carol",
            { method: "DELETE", id: "bob" });
        check("R16 unblock is 200",
            unblocked.status === 200 &&
            unblocked.body.success === true &&
            unblocked.body.blocked === false,
            JSON.stringify(unblocked.body));
        const restored = await call("/api/chat/global", { id: "bob" });
        check("R17 unblock restores the author in history",
            restored.body.messages.some((m) => m.username === "Carol"));

        const muteDenied = await call("/api/chat/admin/mute",
            { method: "POST", id: REGULAR_ID,
                body: { userId: "dave", minutes: 30 } });
        check("R18 a non-admin cannot mute: 403",
            muteDenied.status === 403 &&
            muteDenied.body.error === "NOT_PLATFORM_ADMIN",
            JSON.stringify(muteDenied.body));

        const muteBad = await call("/api/chat/admin/mute",
            { method: "POST", id: ADMIN_ID,
                body: { userId: "dave", minutes: 0 } });
        check("R19 an admin mute of 0 minutes is 400",
            muteBad.status === 400 &&
            muteBad.body.error === "INVALID_MUTE",
            JSON.stringify(muteBad.body));

        const muted = await call("/api/chat/admin/mute",
            { method: "POST", id: ADMIN_ID,
                body: { userId: "dave", minutes: 60 } });
        check("R20 an admin mute is 200 with expiry + count",
            muted.status === 200 && muted.body.success === true &&
            muted.body.muteCount === 1 &&
            typeof muted.body.mutedUntil === "string",
            JSON.stringify(muted.body));

        const mutedPost = await call("/api/chat/global",
            { method: "POST", id: "dave",
                body: { text: "muted via route" } });
        check("R21 the muted player cannot post via REST: 429 MUTED",
            mutedPost.status === 429 &&
            mutedPost.body.error === "MUTED",
            JSON.stringify(mutedPost.body));

        const unmuteDenied = await call("/api/chat/admin/unmute",
            { method: "POST", id: REGULAR_ID,
                body: { userId: "dave" } });
        check("R22 a non-admin cannot unmute: 403",
            unmuteDenied.status === 403,
            JSON.stringify(unmuteDenied.body));

        const unmuted = await call("/api/chat/admin/unmute",
            { method: "POST", id: ADMIN_ID,
                body: { userId: "dave" } });
        check("R23 an admin unmute is 200",
            unmuted.status === 200 && unmuted.body.success === true,
            JSON.stringify(unmuted.body));
        const freePost = await call("/api/chat/global",
            { method: "POST", id: "dave",
                body: { text: "free again via route" } });
        check("R24 after unmute the player posts again",
            freePost.status === 200 && freePost.body.success === true,
            JSON.stringify(freePost.body));
    } finally {
        resetChatNotifier();
        await new Promise((resolve) => server.close(resolve));
    }
}

// ============================================================
// H - NOTIFIER per-socket block filter
// ============================================================

section("notifier: per-socket block filter");

{
    const heard = { alice: [], bob: [], carol: [] };
    const mkSocket = (userId) => ({
        data: { userId },
        emit(event, payload) {
            heard[userId].push({ event, payload });
        }
    });
    const broadcast = [];
    const fakeIo = {
        to(room) {
            return {
                emit(event, payload) {
                    broadcast.push({ room, event, payload });
                }
            };
        },
        in(room) {
            return {
                async fetchSockets() {
                    return [
                        mkSocket("alice"),
                        mkSocket("bob"),
                        mkSocket("carol")
                    ];
                }
            };
        }
    };
    bindChatNotifier(fakeIo);
    try {
        setViewerBlockCheck(async (viewerId, authorId) =>
            viewerId === "bob" && authorId === "alice");

        const message = {
            id: "m1", username: "Alice", body: "hi",
            kind: "message", createdAt: new Date().toISOString()
        };
        const sent = announceChatMessage(message,
            { authorUserId: "alice" });
        await new Promise((resolve) => setTimeout(resolve, 25));
        check("H1 the announce returns true",
            sent === true);
        check("H2 the author hears her own message",
            heard.alice.length === 1 &&
            heard.alice[0].payload.id === "m1");
        check("H3 the viewer who blocked the author hears nothing",
            heard.bob.length === 0,
            JSON.stringify(heard.bob));
        check("H4 an unrelated viewer hears it",
            heard.carol.length === 1 &&
            heard.carol[0].payload.id === "m1");
        check("H5 the filtered path never falls back to broadcast",
            broadcast.length === 0,
            JSON.stringify(broadcast));

        // No author: a system line reaches the whole room.
        const system = {
            id: "m2", username: null, body: "Slow mode is on.",
            kind: "system", createdAt: new Date().toISOString()
        };
        announceChatMessage(system);
        check("H6 without an author the room broadcast runs",
            broadcast.some((e) => e.event === "chat:message" &&
                e.payload.id === "m2"),
            JSON.stringify(broadcast));

        // A hide announcement reaches the room.
        announceMessageHidden("m1");
        check("H7 announceMessageHidden emits chat:messageHidden",
            broadcast.some((e) => e.event === "chat:messageHidden" &&
                e.payload.id === "m1"),
            JSON.stringify(broadcast));

        // fetchSockets fails: fall back to a room broadcast
        // rather than dropping the message for everyone.
        const failingIo = {
            to(room) {
                return {
                    emit(event, payload) {
                        broadcast.push({ room, event, payload });
                    }
                };
            },
            in() {
                return {
                    async fetchSockets() {
                        throw new Error("adapter down");
                    }
                };
            }
        };
        bindChatNotifier(failingIo);
        const before = broadcast.length;
        announceChatMessage(message, { authorUserId: "alice" });
        await new Promise((resolve) => setTimeout(resolve, 25));
        check("H8 a failed per-socket fan-out falls back to broadcast",
            broadcast.length === before + 1 &&
            broadcast[broadcast.length - 1].payload.id === "m1",
            `before=${before} after=${broadcast.length}`);

        // Unbound: silent, false.
        resetChatNotifier();
        check("H9 unbound, the announce is a silent no-op",
            announceChatMessage(message,
                { authorUserId: "alice" }) === false &&
            announceMessageHidden("m1") === false);
    } finally {
        resetChatNotifier();
    }
}

// ============================================================
// S - SOURCE: the wiring exists
// ============================================================

section("source: wiring");

{
    const serverJs = read("server/server.js");
    check("S1 server.js wires the block check into the notifier",
        serverJs.includes("setChatBlockCheck((viewerId, authorId)") &&
        serverJs.includes("chatService.isBlocked(viewerId, authorId)"),
        "setChatBlockCheck not wired");
    const socketJs = read("server/socket/chatSocket.js");
    check("S2 the socket handler fetches history for the viewer",
        socketJs.includes("viewerId: socket.data.userId"));
    check("S3 the socket announce carries the author",
        socketJs.includes("authorUserId: socket.data.userId"));
    const routesJs = read("server/routes/chat.routes.js");
    check("S4 the report route exists",
        routesJs.includes("/global/:messageId/report") &&
        routesJs.includes("announceMessageHidden"));
    check("S5 the block routes exist",
        routesJs.includes("\"/blocks\"") &&
        routesJs.includes("/blocks/:username"));
    check("S6 the admin mute routes exist behind the admin guard",
        routesJs.includes("\"/admin/mute\"") &&
        routesJs.includes("\"/admin/unmute\"") &&
        routesJs.indexOf("\"/admin/mute\"") >
            routesJs.indexOf("requirePlatformAdmin({"));
    const migration = read(
        "database/migrations/055_chat_moderation.sql");
    check("S7 migration 055 defines chat_reports",
        migration.includes("CREATE TABLE IF NOT EXISTS chat_reports") &&
        migration.includes("chat_reports_one_per_reporter"));
    check("S8 migration 055 defines chat_blocks",
        migration.includes("CREATE TABLE IF NOT EXISTS chat_blocks") &&
        migration.includes("chat_blocks_not_self_check"));
    check("S9 migration 055 adds the hidden_at marker",
        migration.includes("hidden_at TIMESTAMPTZ") &&
        migration.includes("idx_chat_messages_visible_recent"));
    check("S10 the socket handler listens for nothing new to " +
        "enforce a mute - postMessage is the one gate",
        (socketJs.match(/postMessage/g) || []).length === 1 &&
        socketJs.includes("chatService.postMessage"));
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
        `\nCHAT MODERATION: ${passed} passed, ` +
        `${failed} failed (DB SECTION CRASHED)\n`);
    process.exitCode = 1;
} else {
    console.log(
        `\nCHAT MODERATION: ${passed} passed, ${failed} failed\n`);
    process.exitCode = failed === 0 ? 0 : 1;
}
