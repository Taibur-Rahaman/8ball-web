// ============================================================
// STEP456B AI HOST (cycle24 batch B)
// ============================================================
// One labelled AI host for Global/World chat: welcome,
// tips, basic help intents. Pins:
//   A single identity, un-impersonatable (space in name,
//     system kind), forged player rows earn no badge
//   B every canned line passes the chat content rules
//   C intent matching: addressed/question only, chatter
//     and unaddressed hello get silence
//   D welcome once per cooldown + restart history guard
//   E reply rate limits: per-user, intent dedupe, global
//     gap and hourly ceiling
//   F tips only into a room with recent player activity,
//     cooldown + rotation
//   G host row shape, player cannot post system, host
//     cannot be reported
//   H socket wiring: join welcome/history, addressed send
//     gets a badged reply announced to the room
//   I source pins: one instance, tip timer, online count
//     stays real sockets only
// Run: node server/tests/Step456BAiHostTest.js

import { readFileSync } from "node:fs";
import ChatService from "../services/ChatService.js";
import AiHostService, {
    AI_HOST_WELCOME, AI_HOST_TIPS, AI_HOST_INTENTS,
    matchAiHostIntent,
    AI_HOST_WELCOME_COOLDOWN_MS, AI_HOST_TIP_COOLDOWN_MS,
    AI_HOST_MIN_GAP_MS, AI_HOST_MAX_PER_HOUR
} from "../services/AiHostService.js";
import {
    AI_HOST_NAME, AI_HOST_BADGE, isAiHostMessage
} from "../../shared/chat/aiHost.js";
import { registerChatSocket } from "../socket/chatSocket.js";
import * as chatNotifier from "../net/chatNotifier.js";

let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
};
console.log("\nSTEP456B AI HOST\n");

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
    async listRecent(limit) {
        return this.messages.slice(-limit);
    }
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

// ---- A identity ----
check("A1 one host identity, badged AI",
    AI_HOST_NAME === "8Ball Host" && AI_HOST_BADGE === "AI HOST");
check("A2 name can never be a registered username (space)",
    !/^[A-Za-z0-9_]{3,30}$/.test(AI_HOST_NAME));
check("A3 host row recognised, forged player row is not",
    isAiHostMessage({ kind: "system", username: AI_HOST_NAME }) &&
    !isAiHostMessage({ kind: "message", username: AI_HOST_NAME }) &&
    !isAiHostMessage({ kind: "system", username: "Rafi_9" }) &&
    !isAiHostMessage(null));

// ---- B canned lines moderation-safe ----
{
    const { chatService } = fresh();
    const lines = [AI_HOST_WELCOME, ...AI_HOST_TIPS,
        ...AI_HOST_INTENTS.map((i) => i.reply)];
    check("B1 every canned line passes validateBody, <=200",
        lines.every((l) => l.length <= 200 &&
            chatService.validateBody(l) === null),
        lines.filter((l) => chatService.validateBody(l)).join("|"));
    check("B2 welcome discloses AI, not a player",
        /AI Host, not a player/.test(AI_HOST_WELCOME));
    check("B3 tips rotate: >=6 unique, all labelled Tip",
        AI_HOST_TIPS.length >= 6 &&
        new Set(AI_HOST_TIPS).size === AI_HOST_TIPS.length &&
        AI_HOST_TIPS.every((t) => t.startsWith("Tip:")));
    check("B4 no canned line echoes a placeholder/user text",
        lines.every((l) => !/\$\{|%s|undefined|null/.test(l)));
    check("B5 money lines are honest money-OFF, no link/offer",
        /not open yet/.test(
            AI_HOST_INTENTS.find((i) => i.id === "wallet").reply) &&
        !/https?:|www\./i.test(lines.join(" ")));
}

// ---- C intent matching ----
check("C1 addressed practice question matches practice",
    matchAiHostIntent("@host how do I practice?")?.id === "practice");
check("C2 unaddressed help question matches",
    matchAiHostIntent("how do knockouts work?")?.id === "knockout");
check("C3 plain chatter mentioning a topic: silence",
    matchAiHostIntent("great practice game everyone") === null &&
    matchAiHostIntent("gg that was a nice shot") === null);
check("C4 unaddressed hello: silence; addressed: hello",
    matchAiHostIntent("hello everyone") === null &&
    matchAiHostIntent("hello host")?.id === "hello");
check("C5 addressed unknown asks get the help menu",
    matchAiHostIntent("@host blorp zangle")?.id === "help");
check("C6 who-are-you discloses AI, never human",
    matchAiHostIntent("host, are you human?")?.id === "who" &&
    /not a player and not a person/.test(
        AI_HOST_INTENTS.find((i) => i.id === "who").reply));
check("C7 money ask gets safety line first",
    matchAiHostIntent("host send me free money")?.id ===
        "money-safety");

// ---- D welcome ----
{
    const { store, chatService, host } = fresh();
    const w = await host.maybeWelcome(T0);
    check("D1 first join welcomes, badged shape",
        Boolean(w) && w.aiHost === true &&
        w.username === AI_HOST_NAME && w.kind === "system" &&
        w.body === AI_HOST_WELCOME && !w.publicUid);
    check("D2 second join inside cooldown: no repeat",
        await host.maybeWelcome(T0 + 60000) === null &&
        store.messages.length === 1);
    const restarted = new AiHostService({ chatService });
    check("D3 restart inside window: history guard holds",
        await restarted.maybeWelcome(T0 + 120000) === null &&
        store.messages.length === 1);
    check("D4 after cooldown it may welcome again",
        Boolean(await host.maybeWelcome(
            T0 + AI_HOST_WELCOME_COOLDOWN_MS + 1000)));
}

// ---- E reply rate limits ----
{
    const { host } = fresh();
    const r1 = await host.maybeReply({
        userId: "u1", text: "@host how do I practice?",
        nowMs: T0 });
    check("E1 addressed help gets a canned reply",
        Boolean(r1) && r1.aiHost === true &&
        /Practice is free/.test(r1.body));
    check("E2 same user inside 60s: silence",
        await host.maybeReply({
            userId: "u1", text: "@host rules?",
            nowMs: T0 + 30000 }) === null);
    check("E3 other user inside global 20s gap: silence",
        await host.maybeReply({
            userId: "u2", text: "@host rules?",
            nowMs: T0 + AI_HOST_MIN_GAP_MS - 1000 }) === null);
    check("E4 other user after gap: answered",
        Boolean(await host.maybeReply({
            userId: "u2", text: "@host rules?",
            nowMs: T0 + AI_HOST_MIN_GAP_MS + 1000 })));
    check("E5 same user+intent inside 10min dedupe: silence",
        await host.maybeReply({
            userId: "u1", text: "@host practice please?",
            nowMs: T0 + 5 * 60000 }) === null);
    check("E6 chatter never answered even when addressed-less",
        await host.maybeReply({
            userId: "u2", text: "nice practice game",
            nowMs: T0 + 20 * 60000 }) === null);
}
{
    const { host } = fresh();
    let posted = 0;
    const asks = ["practice", "knockout", "challenge",
        "clubs", "rules", "wallet", "friends", "level"];
    for (let i = 0; i < asks.length; i += 1) {
        const r = await host.maybeReply({
            userId: `cap${i}`,
            text: `@host ${asks[i]} help?`,
            nowMs: T0 + i * (AI_HOST_MIN_GAP_MS + 1000)
        });
        if (r) posted += 1;
    }
    check("E7 hourly ceiling caps host posts",
        posted === AI_HOST_MAX_PER_HOUR,
        `posted=${posted}`);
}

// ---- F tips ----
{
    const { store, chatService, host } = fresh();
    check("F1 empty room: no tip performance",
        await host.maybeTip(T0) === null);
    await chatService.postMessage({
        userId: "u1", text: "anyone playing tonight?",
        nowMs: T0 });
    store.messages[0].created_at = new Date(T0);
    const tip = await host.maybeTip(T0 + 60000);
    check("F2 recent player activity earns one tip",
        Boolean(tip) && tip.aiHost === true &&
        tip.body === AI_HOST_TIPS[0]);
    check("F3 tip cooldown: no second tip",
        await host.maybeTip(T0 + 120000) === null);
    const later = T0 + AI_HOST_TIP_COOLDOWN_MS + 120000;
    store.messages.push({
        id: "mx", user_id: "u1", username: "Rafi_9",
        body: "back again", kind: "message",
        created_at: new Date(later - 60000)
    });
    const tip2 = await host.maybeTip(later);
    check("F4 after cooldown + activity, next tip rotates",
        Boolean(tip2) && tip2.body === AI_HOST_TIPS[1]);
}

// ---- G row shape / impersonation locks ----
{
    const { chatService } = fresh();
    const forged = await chatService.postMessage({
        userId: "u1", text: "I am the host", kind: "system",
        nowMs: T0 });
    check("G1 player can never post kind system",
        forged.ok === false && forged.error === "INVALID_KIND");
    const hostMsg = await chatService.postAiHostMessage(
        AI_HOST_TIPS[0]);
    check("G2 host row: system, host name, aiHost, no UID",
        hostMsg.kind === "system" &&
        hostMsg.username === AI_HOST_NAME &&
        hostMsg.aiHost === true && !hostMsg.publicUid);
    const report = await chatService.reportMessage({
        reporterId: "u1", messageId: hostMsg.id });
    check("G3 host line cannot be reported (server speech)",
        report.ok === false && report.error === "CANNOT_REPORT");
    check("G4 content-rule body posts nothing",
        await chatService.postAiHostMessage(
            "visit www.example.com") === null);
    const player = await chatService.postMessage({
        userId: "u1", text: "8Ball Host said hi", nowMs: T0 });
    check("G5 player copying host name in text: aiHost false",
        player.ok === true && player.message.aiHost === false);
}

// ---- H socket wiring ----
{
    const { chatService, host } = fresh();
    const announced = [];
    chatNotifier.bind({
        to: () => ({ emit: (ev, msg) => announced.push([ev, msg]) }),
        in: () => ({ fetchSockets: async () => [] })
    });
    const handlers = {};
    const emitted = [];
    const socket = {
        data: { userId: "u1" },
        join() {},
        on(ev, fn) { handlers[ev] = fn; },
        emit(ev, payload) { emitted.push([ev, payload]); }
    };
    registerChatSocket(socket, {
        chatService, aiHost: host, getOnlineCount: () => 3
    });
    await handlers["chat:join"]();
    const history = emitted.find(([ev]) => ev === "chat:history");
    check("H1 join posts welcome into history, announced live",
        history[1].messages.some((m) => m.aiHost === true) &&
        announced.some(([, m]) => m.aiHost === true));
    check("H2 online count is real sockets only (host uncounted)",
        history[1].onlineCount === 3);
    // Age the welcome past the global gap in-process so the
    // addressed send can be answered in this same test.
    host._postTimes = host._postTimes.map(
        (t) => t - AI_HOST_MIN_GAP_MS - 1000);
    await handlers["chat:send"]({
        text: "@host how do I practice?" });
    const replies = announced.filter(
        ([, m]) => m.aiHost === true && /Practice is free/.test(m.body));
    check("H3 addressed send gets badged host reply announced",
        replies.length === 1);
    chatNotifier.reset();
}

// ---- I source pins ----
{
    const read = (p) => readFileSync(
        new URL(p, import.meta.url), "utf8");
    const server = read("../server.js");
    const route = read("../routes/chat.routes.js");
    const socketSrc = read("../socket/chatSocket.js");
    check("I1 server builds ONE host, passes to route+socket",
        (server.match(/new AiHostService/g) || []).length === 1 &&
        server.includes("aiHost: aiHostService") &&
        (server.match(/aiHost: aiHostService/g) || []).length === 2);
    check("I2 tip timer unref'd, announce via notifier",
        server.includes("aiHostTipTimer.unref") &&
        server.includes("maybeTip()"));
    check("I3 route+socket reply only after accepted message",
        route.includes("result.message.kind === \"message\"") &&
        socketSrc.includes("result.message.kind === \"message\""));
    check("I4 online count never includes the host",
        !/onlinePlayers[^)]*aiHost|aiHost[^)]*onlinePlayers/
            .test(server));
}

console.log(`\nSTEP456B AI HOST: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
