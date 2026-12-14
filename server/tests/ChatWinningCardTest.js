// ============================================================
// WINNING CARD -> GLOBAL CHAT (§6, 2026-12-15; kind 'winning'
// + durable dedupe, Wave 4 / migration 065)
// ============================================================
//
// Winner-only, 1 per match, server-validated: the client sends
// only matchId + hideAmount; winner, opponent (masked
// server-side) and amount (MATCH_WIN figure) come from server
// rows. Since 065 the row is kind 'winning' carrying match_id
// (no WINNER: body prefix), and the 1-per-match limit is the
// unique partial index - durable across restarts, which the
// memory store below simulates by enforcing the same
// uniqueness in insertMessage, and section C proves on real
// Postgres when a disposable database is available.
//
// Run: node server/tests/ChatWinningCardTest.js

import ChatService, {
    PostgresChatStore,
    formatWinningCardChatLine,
    WINNING_CARD_CHAT_PREFIX
} from "../services/ChatService.js";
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

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`); }
}
function section(t) { console.log(`\n  -- ${t} --`); }

const U = 1_000_000;

class MemoryStore {
    constructor() {
        this.messages = [];
        this.accounts = new Map([
            ["winner-1", { username: "RahimRocks42",
                created_at: new Date(0), matches_played: 50 }]
        ]);
        this.matches = new Map([
            ["m-1", { status: "FINISHED", winner_id: "winner-1",
                opponent_username: "KarimTheGreat",
                amount_units: String(1.8 * U) }],
            ["m-2", { status: "PLAYING", winner_id: null,
                opponent_username: "KarimTheGreat", amount_units: null }]
        ]);
        this.seq = 0;
    }
    async getAccount(id) { return this.accounts.get(id) || null; }
    async getWinningCardMatch(id) { return this.matches.get(id) || null; }
    async insertMessage({ userId, username, body, kind, matchId }) {
        // The 065 unique partial index, simulated: a second
        // winning row for one match inserts nothing.
        if (kind === "winning" && matchId &&
            this.messages.some((m) =>
                m.kind === "winning" && m.match_id === matchId)) {
            return null;
        }
        const row = { id: ++this.seq, user_id: userId, username,
            body, kind, match_id: matchId || null,
            created_at: new Date() };
        this.messages.push(row);
        return row;
    }
    async getMessage(id) {
        return this.messages.find((m) => m.id === id) || null;
    }
    async pruneOlderThan() {}
    async listRecent() { return [...this.messages]; }
    async getBlockedAuthorIds() { return []; }
    async getMute() { return null; }
    async setMute() {}
    async countSince() { return 0; }
}

section("A formatter");
const line = formatWinningCardChatLine({
    winnerName: "RahimRocks42", opponentMasked: "Kar###",
    amountUnits: 1.8 * U
});
check("A1 line names winner, masked opponent, amount, no prefix",
    line.startsWith("RahimRocks42 beat Kar###") &&
    !line.startsWith(WINNING_CARD_CHAT_PREFIX) &&
    line.includes("1.8 USDT"), line);
check("A2 hidden amount omitted", !formatWinningCardChatLine({
    winnerName: "RahimRocks42", opponentMasked: "Kar###",
    amountUnits: null
}).includes("USDT"));
check("A3 legacy prefix constant kept for old system rows",
    WINNING_CARD_CHAT_PREFIX === "WINNER: ");

section("B postWinningCardMessage");
const store = new MemoryStore();
const chat = new ChatService({ store });

const ok = await chat.postWinningCardMessage({
    userId: "winner-1", matchId: "m-1", hideAmount: false
});
check("B1 winner posts", ok.ok === true);
check("B2 opponent masked server-side, never full name",
    ok.message.body.includes("Kar###") &&
    !ok.message.body.includes("KarimTheGreat"), ok.message.body);
check("B3 amount is server MATCH_WIN figure",
    ok.message.body.includes("1.8 USDT"));
check("B4 kind winning, no user/match id in public shape",
    ok.message.kind === "winning" &&
    !("user_id" in ok.message) && !("userId" in ok.message) &&
    !("match_id" in ok.message) && !("matchId" in ok.message),
    JSON.stringify(ok.message));

const again = await chat.postWinningCardMessage({
    userId: "winner-1", matchId: "m-1", hideAmount: false
});
check("B5 second post same match refused 1/match",
    !again.ok && again.error === "ALREADY_POSTED");
check("B6 only one row stored, kind winning with match_id",
    store.messages.length === 1 &&
    store.messages[0].kind === "winning" &&
    store.messages[0].match_id === "m-1");

const loser = await chat.postWinningCardMessage({
    userId: "loser-9", matchId: "m-1", hideAmount: false
});
check("B7 non-winner refused (already-posted or not-winner)",
    !loser.ok && ["ALREADY_POSTED", "NOT_WINNER"].includes(loser.error));

const store2 = new MemoryStore();
const chat2 = new ChatService({ store: store2 });
const notWinner = await chat2.postWinningCardMessage({
    userId: "loser-9", matchId: "m-1", hideAmount: false
});
check("B8 loser refused NOT_WINNER on fresh match",
    !notWinner.ok && notWinner.error === "NOT_WINNER");
const unfinished = await chat2.postWinningCardMessage({
    userId: "winner-1", matchId: "m-2", hideAmount: false
});
check("B9 unfinished match refused",
    !unfinished.ok && unfinished.error === "MATCH_NOT_FOUND");
const missing = await chat2.postWinningCardMessage({
    userId: "winner-1", matchId: "nope", hideAmount: false
});
check("B10 unknown match refused",
    !missing.ok && missing.error === "MATCH_NOT_FOUND");
const hiddenPost = await chat2.postWinningCardMessage({
    userId: "winner-1", matchId: "m-1", hideAmount: true
});
check("B11 hideAmount posts without amount",
    hiddenPost.ok && !hiddenPost.message.body.includes("USDT"));
const bad = await chat2.postWinningCardMessage({
    userId: "winner-1", matchId: "", hideAmount: false
});
check("B12 empty matchId refused",
    !bad.ok && bad.error === "INVALID_MATCH");

// A fresh service over the same store is a restart: the
// in-process set is empty, so only the durable uniqueness
// can refuse this - and it does.
const restarted = new ChatService({ store });
const afterRestart = await restarted.postWinningCardMessage({
    userId: "winner-1", matchId: "m-1", hideAmount: false
});
check("B13 dedupe survives a restart (durable, not the set)",
    !afterRestart.ok && afterRestart.error === "ALREADY_POSTED" &&
    store.messages.length === 1,
    JSON.stringify(afterRestart));

const forged = await chat.postMessage({
    userId: "winner-1", text: "I won, honest", kind: "winning"
});
check("B14 a player cannot post kind winning",
    !forged.ok && forged.error === "INVALID_KIND");

const reported = await chat.reportMessage({
    reporterId: "loser-9", messageId: ok.message.id
});
check("B15 a winning card cannot be reported",
    !reported.ok && reported.error === "CANNOT_REPORT");

const history = await chat.listRecent({ viewerId: "loser-9" });
check("B16 history carries the card, still no match id",
    history.messages.length === 1 &&
    history.messages[0].kind === "winning" &&
    !("match_id" in history.messages[0]) &&
    !("matchId" in history.messages[0]));

// ============================================================
// C - POSTGRES (scratch, disposable): migration 065 itself
// ============================================================

section("C postgres migration 065 (scratch)");

const permission = await checkCreateDatabasePermission();

if (!permission.ok) {
    console.log(`  NOTE  DB section skipped - ${permission.reason}`);
    console.log("  NOTE  migration 065 NOT verified by this run.");
} else {
    const scratch = scratchDatabaseName();
    assertNotProduction(scratch);
    await createScratchDatabase(scratch);
    let pool = null;
    try {
        await migrateScratchDatabase(scratch);
        redirectProcessToScratch(scratch);
        pool = await scratchPool(scratch);

        const applied = await pool.query(
            `SELECT COUNT(*)::int AS n FROM schema_migrations
              WHERE name = '065_chat_winning_kind.sql'`);
        check("C1 migration 065 is recorded",
            applied.rows[0].n === 1);

        const idx = await pool.query(
            `SELECT indexdef FROM pg_indexes
              WHERE schemaname = 'public'
                AND indexname =
                    'chat_messages_winning_match_uidx'`);
        check("C2 unique partial index exists",
            idx.rows.length === 1 &&
            /UNIQUE/i.test(idx.rows[0].indexdef) &&
            idx.rows[0].indexdef.includes("winning"),
            JSON.stringify(idx.rows));

        const mkUser = async (name) => (await pool.query(
            `INSERT INTO users (username, email, password_hash)
             VALUES ($1, $2, 'x') RETURNING id`,
            [name, `${name}@example.invalid`])).rows[0].id;
        const winner = await mkUser("wcwinner");
        const loserId = await mkUser("wcloser");
        const matchId = (await pool.query(
            `INSERT INTO matches (mode, status, winner_id,
                                  entry_fee, pot_amount)
             VALUES ('1V1', 'FINISHED', $1, 1000000, 2000000)
             RETURNING id`, [winner])).rows[0].id;
        await pool.query(
            `INSERT INTO match_players
                    (match_id, user_id, seat_number, status)
             VALUES ($1, $2, 1, 'WINNER'), ($1, $3, 2, 'LOSER')`,
            [matchId, winner, loserId]);
        await pool.query(
            `INSERT INTO wallet_transactions
                    (user_id, type, amount, balance_before,
                     balance_after, reference_id)
             VALUES ($1, 'MATCH_WIN', 1800000, 0, 1800000, $2)`,
            [winner, matchId]);

        const pgStore = new PostgresChatStore(pool);
        const pgChat = new ChatService({ store: pgStore });
        const posted = await pgChat.postWinningCardMessage({
            userId: winner, matchId, hideAmount: false
        });
        check("C3 winner posts kind winning on Postgres",
            posted.ok === true &&
            posted.message.kind === "winning" &&
            posted.message.body.includes("1.8 USDT"),
            JSON.stringify(posted));

        const row = await pool.query(
            `SELECT kind, match_id FROM chat_messages
              WHERE id = $1`, [posted.message.id]);
        check("C4 row carries match_id",
            row.rows[0].kind === "winning" &&
            row.rows[0].match_id === matchId);

        // Restart: a brand-new service, empty in-process set.
        const pgRestarted = new ChatService({
            store: new PostgresChatStore(pool)
        });
        const repost = await pgRestarted.postWinningCardMessage({
            userId: winner, matchId, hideAmount: false
        });
        check("C5 repost after restart refused by the index",
            !repost.ok && repost.error === "ALREADY_POSTED",
            JSON.stringify(repost));

        const count = await pool.query(
            `SELECT COUNT(*)::int AS n FROM chat_messages
              WHERE kind = 'winning' AND match_id = $1`,
            [matchId]);
        check("C6 exactly one winning row for the match",
            count.rows[0].n === 1);

        // The equivalence CHECK: no match_id on other kinds,
        // and no winning row without one.
        let squatRefused = false;
        try {
            await pool.query(
                `INSERT INTO chat_messages
                        (user_id, username, body, kind, match_id)
                 VALUES ($1, 'wcwinner', 'squat', 'message', $2)`,
                [winner, matchId]);
        } catch { squatRefused = true; }
        check("C7 a player row cannot carry a match_id",
            squatRefused);

        let orphanRefused = false;
        try {
            await pool.query(
                `INSERT INTO chat_messages (body, kind)
                 VALUES ('orphan card', 'winning')`);
        } catch { orphanRefused = true; }
        check("C8 a winning row must name its match",
            orphanRefused);

        // Legacy Wave 2 rows stay valid and listed.
        await pool.query(
            `INSERT INTO chat_messages (username, body, kind)
             VALUES ('OldWinner', 'WINNER: OldWinner beat Kar###',
                     'system')`);
        const pgHistory = await pgChat.listRecent({});
        check("C9 legacy system card still lists beside winning",
            pgHistory.messages.some((m) =>
                m.kind === "system" &&
                m.body.startsWith("WINNER: ")) &&
            pgHistory.messages.some((m) => m.kind === "winning"));
    } finally {
        try { if (pool) await pool.end(); } catch { /* closed */ }
        const appPool =
            (await import("../config/database.js")).default;
        try { await appPool.end(); } catch { /* closed */ }
        await cleanupScratchDatabase(scratch);
    }
}

console.log(`\nChatWinningCard: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
