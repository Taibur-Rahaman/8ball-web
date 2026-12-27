// Wave24-A server rules: World level gate + emoji quick chat.
// Batch G (Sir, 22 Dec 2026) re-baseline: in-match chat is
// preset + emoji ONLY - the friend/clubmate typing exception
// is gone (full suite: MatchChatPresetOnlyTest.js). World
// free typing above is unchanged.
// Run: node server/tests/ChatDrawerServerTest.js
import ChatService, {
    CHAT_WORLD_MIN_LEVEL, worldChatCanPost
} from "../services/ChatService.js";
import {
    matchFreeTextAllowed
} from "../services/MatchChatPolicy.js";
import { EMOTES, findEmote } from "../../shared/constants/Emotes.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`); }
}
console.log("\nCHAT DRAWER SERVER (Wave24-A)\n");

function store(accounts) {
    return {
        messages: [],
        async getAccount(id) { return accounts[id] || null; },
        async insertMessage(m) {
            const row = { id: `m${this.messages.length}`, ...m,
                created_at: new Date() };
            this.messages.push(row); return row;
        },
        async listRecent() { return this.messages; },
        async pruneOlderThan() {},
        async countSince() { return 0; },
        async getMute() { return null; },
        async setMute() {},
        async getBlockedAuthorIds() { return []; }
    };
}
const old = new Date(Date.now() - 30 * 864e5);

// A level gate
check("A1 min level is 3", CHAT_WORLD_MIN_LEVEL === 3);
check("A2 below gate cannot post, at gate can",
    !worldChatCanPost({ level: 1 }) && !worldChatCanPost({ level: 2 }) &&
    worldChatCanPost({ level: 3 }) && worldChatCanPost({ level: 10 }));
{
    const svc = new ChatService({ store: store({
        low: { username: "Low", created_at: old, matches_played: 50, level: 2 },
        ok: { username: "Ok", created_at: old, matches_played: 50, level: 3 }
    })});
    const refused = await svc.postMessage({ userId: "low", text: "hello world" });
    check("A3 server refuses below-gate post (LEVEL_GATE)",
        !refused.ok && refused.error === "LEVEL_GATE" && refused.minLevel === 3);
    const allowed = await svc.postMessage({ userId: "ok", text: "hello world" });
    check("A4 at-gate post accepted", allowed.ok === true);
    const hist = await svc.listRecent({ viewerId: "low" });
    check("A5 history still readable + canPost false",
        hist.messages.length === 1 && hist.canPost === false && hist.minLevel === 3);
    const histOk = await svc.listRecent({ viewerId: "ok" });
    check("A6 history canPost true at gate", histOk.canPost === true);
}

// B quick-chat restriction (Batch G: preset + emoji only,
// whoever the opponent is)
check("B1 friend may NOT type in-match",
    matchFreeTextAllowed({ seated: true, isFriend: true }) === false);
check("B2 clubmate may NOT type in-match",
    matchFreeTextAllowed({ seated: true, isClubmate: true }) === false);
check("B3 stranger may not type (phrase/emoji only)",
    matchFreeTextAllowed({ seated: true }) === false);
check("B4 watcher never types, even if friend",
    matchFreeTextAllowed({ seated: true, watcher: true, isFriend: true }) === false);
check("B5 not seated may not type",
    matchFreeTextAllowed({ isFriend: true }) === false);

// C emoji quick chat
check("C1 emoji phrases exist by id",
    findEmote("clap")?.text === "👏" && findEmote("fire")?.text === "🔥" &&
    EMOTES.length === 12);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
