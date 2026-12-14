// ============================================================
// WINNING CARD -> GLOBAL CHAT (§6, 2026-12-15)
// ============================================================
//
// Winner-only, 1 per match, server-validated: the client sends
// only matchId + hideAmount; winner, opponent (masked
// server-side) and amount (MATCH_WIN figure) come from server
// rows. In-memory store, same shape as PostgresChatStore plus
// getWinningCardMatch.
//
// Run: node server/tests/ChatWinningCardTest.js

import ChatService, {
    formatWinningCardChatLine
} from "../services/ChatService.js";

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
    async insertMessage({ userId, username, body, kind }) {
        const row = { id: ++this.seq, user_id: userId, username,
            body, kind, created_at: new Date() };
        this.messages.push(row);
        return row;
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
check("A1 line names winner, masked opponent, amount",
    line.startsWith("WINNER: RahimRocks42 beat Kar###") &&
    line.includes("1.8 USDT"), line);
check("A2 hidden amount omitted", !formatWinningCardChatLine({
    winnerName: "RahimRocks42", opponentMasked: "Kar###",
    amountUnits: null
}).includes("USDT"));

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
check("B4 kind system, no user id in public shape",
    ok.message.kind === "system" && !("user_id" in ok.message) &&
    !("userId" in ok.message));

const again = await chat.postWinningCardMessage({
    userId: "winner-1", matchId: "m-1", hideAmount: false
});
check("B5 second post same match refused 1/match",
    !again.ok && again.error === "ALREADY_POSTED");
check("B6 only one row stored", store.messages.length === 1);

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

console.log(`\nChatWinningCard: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
