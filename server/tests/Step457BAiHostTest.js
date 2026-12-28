// ============================================================
// STEP457B AI HOST daily check (cycle25 batch B)
// ============================================================
// Self-found problems on the Step456B host, fixed + pinned:
//   A lookalike usernames (8Ball_Host / 8BallHost / AIHost
//     / decorated) were registrable, renameable and
//     mintable via OAuth profile names - now reserved on
//     every minting path, normal names untouched
//   B ordinary chatter earned unsolicited replies ("what a
//     great practice game", "my host, Karim...") - now
//     silence; real help questions + addressed asks still
//     answered; money-safety pitch warned even unaddressed
//   C practice reply omitted the Human Model level
//   D welcome restart guard keyed to ANY host post in a
//     50-row page (tip suppressed a due welcome; busy room
//     could re-welcome) - now welcome-body, 500 deep
//   E exactly one identity + rate limits still hold
// Run: node server/tests/Step457BAiHostTest.js

import { readFileSync } from "node:fs";
import ChatService from "../services/ChatService.js";
import AiHostService, {
    AI_HOST_WELCOME, AI_HOST_INTENTS, matchAiHostIntent,
    AI_HOST_WELCOME_COOLDOWN_MS, AI_HOST_MIN_GAP_MS
} from "../services/AiHostService.js";
import {
    AI_HOST_NAME, AI_HOST_BADGE, isAiHostMessage,
    isReservedAiHostUsername
} from "../../shared/chat/aiHost.js";
// Auth/OAuth services are source-pinned below: importing
// them needs bcrypt, absent from the shared deps tree
// (pre-existing; Step456B noted the same).

let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
};
console.log("\nSTEP457B AI HOST DAILY CHECK\n");

class MemoryStore {
    constructor() {
        this.messages = []; this.seq = 0;
        this.accounts = new Map(); this.mutes = new Map();
    }
    account(id, username) {
        this.accounts.set(id, {
            username, level: 7, matches_played: 50,
            created_at: new Date(Date.now() - 90 * 86400000)
        });
    }
    async getAccount(id) { return this.accounts.get(id) || null; }
    async insertMessage({ userId, username, body, kind }) {
        const row = {
            id: `m${++this.seq}`, user_id: userId, username,
            body, kind, created_at: new Date()
        };
        this.messages.push(row);
        return row;
    }
    async listRecent(limit) { return this.messages.slice(-limit); }
    async pruneOlderThan() {}
    async countSince() { return 0; }
    async getMute(id) { return this.mutes.get(id) || null; }
    async setMute(id, until, count) {
        this.mutes.set(id, { muted_until: until, mute_count: count });
    }
    async getMessage(id) {
        return this.messages.find((m) => m.id === id) || null;
    }
    async getBlockedAuthorIds() { return []; }
}
const fresh = () => {
    const store = new MemoryStore();
    store.account("u1", "Rafi_9");
    store.account("u2", "Mina_Pots");
    const chatService = new ChatService({ store });
    return { store, chatService,
        host: new AiHostService({ chatService }) };
};
const T0 = Date.now();

// ---- A lookalike reservation ----
check("A1 lookalikes reserved (case/underscore/decorated)",
    ["8Ball_Host", "8ballhost", "8BALLHOST", "x8BallHostx",
     "8Ball_Host_Official", "AIHost", "ai_host", "AIHost_99",
     "OfficialAIHost"].every(isReservedAiHostUsername));
check("A2 normal names untouched",
    ["Rafi_9", "HostKarim", "GhostBall", "Mina_Pots",
     "BallHost99", "Aisha_7"].every(
        (n) => !isReservedAiHostUsername(n)) &&
    !isReservedAiHostUsername(null) &&
    !isReservedAiHostUsername(42));
{
    const src = (p) => readFileSync(
        new URL(p, import.meta.url), "utf8");
    const auth = src("../services/AuthService.js");
    check("A3 registration refuses lookalikes pre-DB",
        auth.includes("isReservedAiHostUsername(username)") &&
        auth.includes("That username is reserved."));
    check("A4 OAuth minting replaces lookalike stems",
        ["../services/GoogleAuthService.js",
         "../services/FacebookAuthService.js"].every((p) =>
            src(p).includes(
                "isReservedAiHostUsername(stem)")));
    const profile = src("../routes/profile.routes.js");
    check("A5 profile rename refuses lookalikes",
        profile.includes(
            "isReservedAiHostUsername(body.username)") &&
        profile.includes("USERNAME_RESERVED"));
}

// ---- B chatter silence / help still answered ----
check("B1 exclamatory/rhetorical chatter: silence",
    ["what a great practice game", "how good was that shot",
     "where is my cue lol", "what level are you bro",
     "can i join your club", "why is the 8 ball so hard",
     "when is the tournament", "what a foul that was",
     "help me beat this guy, he uses spin",
     "my host, karim, is online",
     "host the tournament tonight?", "the host is late",
     "hello everyone", "great practice game!"]
        .every((t) => matchAiHostIntent(t) === null));
check("B2 real help questions still answered unaddressed",
    matchAiHostIntent("how do knockouts work?")?.id ===
        "knockout" &&
    matchAiHostIntent("how do I practice?")?.id ===
        "practice" &&
    matchAiHostIntent("where are clubs?")?.id === "clubs" &&
    matchAiHostIntent("where is the challenges board")?.id ===
        "challenge" &&
    matchAiHostIntent("can I deposit?")?.id === "wallet" &&
    matchAiHostIntent("can i join a club?")?.id === "clubs" &&
    matchAiHostIntent("help, how do I report someone")?.id ===
        "report-block");
check("B3 addressed asks still answered, one identity",
    matchAiHostIntent("@host how do I practice?")?.id ===
        "practice" &&
    matchAiHostIntent("host, are you human?")?.id === "who" &&
    matchAiHostIntent("hello host")?.id === "hello" &&
    matchAiHostIntent("@host blorp zangle")?.id === "help");
check("B4 money pitch warned even unaddressed",
    matchAiHostIntent("send me free money")?.id ===
        "money-safety" &&
    matchAiHostIntent("free coins dm me")?.id ===
        "money-safety");

// ---- C practice copy current ----
{
    const practice = AI_HOST_INTENTS
        .find((i) => i.id === "practice").reply;
    check("C1 practice lists Easy/Medium/Hard/Human Model",
        /Easy, Medium, Hard or Human Model/.test(practice) &&
        /play the computer/.test(practice) &&
        practice.length <= 200);
}

// ---- D welcome guard ----
{
    const { store, chatService } = fresh();
    // A recent host TIP/reply in history, no welcome: a due
    // welcome must still post after a restart.
    store.messages.push({
        id: "h-tip", user_id: null, username: AI_HOST_NAME,
        body: "Tip: position beats power.", kind: "system",
        created_at: new Date(T0 - 60000)
    });
    const restarted = new AiHostService({ chatService });
    const w = await restarted.maybeWelcome(T0);
    check("D1 recent tip does not suppress a due welcome",
        Boolean(w) && w.body === AI_HOST_WELCOME &&
        w.aiHost === true);
}
{
    const { store, chatService } = fresh();
    // Welcome 1h ago, then 120 player rows push it out of a
    // 50-row page: restart must not re-welcome inside 6h.
    store.messages.push({
        id: "h-w", user_id: null, username: AI_HOST_NAME,
        body: AI_HOST_WELCOME, kind: "system",
        created_at: new Date(T0 - 3600000)
    });
    for (let i = 0; i < 120; i += 1) {
        store.messages.push({
            id: `p${i}`, user_id: "u1", username: "Rafi_9",
            body: `msg ${i}`, kind: "message",
            created_at: new Date(T0 - 3500000 + i * 1000)
        });
    }
    const restarted = new AiHostService({ chatService });
    check("D2 busy room: no re-welcome inside cooldown",
        await restarted.maybeWelcome(T0) === null &&
        store.messages.filter(
            (m) => m.body === AI_HOST_WELCOME).length === 1);
    check("D3 welcome allowed again after cooldown",
        Boolean(await restarted.maybeWelcome(
            T0 + AI_HOST_WELCOME_COOLDOWN_MS + 1000)));
}

// ---- E one identity + rate limits intact ----
check("E1 exactly one host identity, badged, unforgeable",
    AI_HOST_NAME === "8Ball Host" &&
    AI_HOST_BADGE === "AI HOST" &&
    isAiHostMessage({ kind: "system", username: AI_HOST_NAME }) &&
    !isAiHostMessage(
        { kind: "message", username: "8Ball_Host" }));
{
    const { host } = fresh();
    const r1 = await host.maybeReply({
        userId: "u1", text: "@host how do I practice?",
        nowMs: T0 });
    check("E2 addressed reply badged, Human Model named",
        Boolean(r1) && r1.aiHost === true &&
        /Human Model/.test(r1.body));
    check("E3 chatter gets no reply, global gap holds",
        await host.maybeReply({
            userId: "u2", text: "what a great practice game",
            nowMs: T0 + AI_HOST_MIN_GAP_MS + 1000 }) === null &&
        await host.maybeReply({
            userId: "u2", text: "@host rules?",
            nowMs: T0 + 1000 }) === null);
}

console.log(`\nSTEP457B: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
