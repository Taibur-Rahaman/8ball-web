// ============================================================
// DISCLOSED HOUSE CHAT DIRECTOR
// ============================================================
//
// Covers the server-only World Chat automation:
//   * every curated line passes the normal chat validator;
//   * batches use distinct accounts and bounded offsets;
//   * the director sends through the injected post seam, caps
//     traffic, and stops its timer;
//   * ChatService labels @8ball.bot authors in live and history
//     payloads without renaming the database row;
//   * ordinary players cannot use the house-bot post path.
//
// Run: node server/tests/HouseChatDirectorTest.js

import fs from "node:fs";
import ChatService from "../services/ChatService.js";
import HouseChatDirector, {
    chooseHouseChatBatch,
    HOUSE_CHAT_LINES,
    HOUSE_CHAT_CLUSTERS
} from "../bots/houseChatDirector.js";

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

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const accounts = Array.from({ length: 16 }, (_, index) => ({
    id: `bot-${index + 1}`,
    username: `HouseName${index + 1}`
}));

console.log("\nHOUSE CHAT DIRECTOR\n");

section("A curated content is chat-valid");

{
    const chat = new ChatService({ store: {} });
    check("A1 content library is non-empty",
        HOUSE_CHAT_LINES.length >= 40,
        `lines=${HOUSE_CHAT_LINES.length}`);
    check("A2 clusters contain 2-3 lines",
        HOUSE_CHAT_CLUSTERS.every((cluster) =>
            cluster.length >= 2 && cluster.length <= 3));
    for (const line of HOUSE_CHAT_LINES) {
        check(`A3 allowed line: ${line}`,
            chat.validateBody(line) === null,
            chat.validateBody(line));
    }
}

section("B pure batch planning");

{
    const lineBatch = chooseHouseChatBatch(accounts, {
        random: () => 0.99
    });
    check("B1 high random chooses one standalone line",
        lineBatch.kind === "line" &&
        lineBatch.messages.length === 1 &&
        lineBatch.messages[0].offsetMs === 0);
    check("B2 line account exists",
        accounts.some((a) => a.id === lineBatch.messages[0].accountId));

    const cluster = chooseHouseChatBatch(accounts, {
        random: () => 0.01,
        burstGapMinMs: 1000,
        burstGapMaxMs: 2000
    });
    check("B3 low random chooses a cluster",
        cluster.kind === "cluster" &&
        cluster.messages.length >= 2);
    const ids = cluster.messages.map((m) => m.accountId);
    check("B4 cluster uses distinct accounts",
        new Set(ids).size === ids.length,
        ids.join(","));
    check("B5 cluster offsets are ordered and bounded",
        cluster.messages.every((m, i) =>
            i === 0
                ? m.offsetMs === 0
                : m.offsetMs >= 1000 * i && m.offsetMs <= 2000 * i),
        JSON.stringify(cluster.messages.map((m) => m.offsetMs)));

    const excluded = accounts.slice(0, 15).map((a) => a.id);
    const forced = chooseHouseChatBatch(accounts, {
        random: () => 0.99,
        excludeIds: excluded
    });
    check("B6 exclusion leaves the available account",
        forced.messages[0].accountId === accounts[15].id);

    const allExcluded = chooseHouseChatBatch(accounts, {
        random: () => 0.99,
        excludeIds: accounts.map((a) => a.id)
    });
    check("B7 excluding everyone falls back instead of failing",
        allExcluded.messages.length === 1);

    check("B8 no accounts means no batch",
        chooseHouseChatBatch([]) === null);
}

section("C director scheduling seam");

{
    const sent = [];
    const director = new HouseChatDirector({
        accounts,
        random: () => 0.5, // standalone line branch
        postMessage: async (message) => {
            sent.push(message);
            return { ok: true, message: { id: `live-${sent.length}` } };
        },
        startMinMs: 0,
        startMaxMs: 0,
        batchMinMs: 0,
        batchMaxMs: 0,
        burstGapMinMs: 0,
        burstGapMaxMs: 0,
        accountCooldownMs: 0,
        maxMessagesPerMinute: 100
    });

    await director.tick(1_000);
    check("C1 first due tick sends one message",
        sent.length === 1, `sent=${sent.length}`);
    check("C2 sent payload names an account and curated text",
        typeof sent[0].userId === "string" &&
        typeof sent[0].text === "string" &&
        sent[0].text.length > 0);

    for (let i = 0; i < 4; i += 1) {
        await director.tick(1_000);
    }
    check("C3 repeated due ticks keep sending",
        sent.length === 5, `sent=${sent.length}`);

    director.stop();
    check("C4 stop clears timer", director.timer === null);
    const afterStop = sent.length;
    await director.tick(2_000);
    check("C5 stopped director does not tick",
        sent.length === afterStop);

    const started = new HouseChatDirector({
        accounts,
        postMessage: async () => ({ ok: true }),
        startMinMs: 60_000,
        startMaxMs: 60_000
    });
    started.start();
    check("C6 start arms one unref-able timer",
        started.timer !== null);
    started.stop();
    check("C7 stop clears start timer", started.timer === null);
}

section("D director rate cap");

{
    const sent = [];
    const limited = new HouseChatDirector({
        accounts,
        random: () => 0.5,
        postMessage: async (message) => {
            sent.push(message);
            return { ok: true };
        },
        batchMinMs: 0,
        batchMaxMs: 0,
        burstGapMinMs: 0,
        burstGapMaxMs: 0,
        accountCooldownMs: 0,
        maxMessagesPerMinute: 2
    });

    await limited.tick(5_000);
    await limited.tick(5_000);
    await limited.tick(5_000);
    check("D1 global per-minute cap is enforced",
        sent.length === 2, `sent=${sent.length}`);
    limited.stop();
}

section("E ChatService public identity override");

{
    const accountsById = new Map([
        ["bot-1", {
            username: "Liam Carter",
            public_uid: "A1B2C3D4",
            house_bot: true
        }],
        ["human-1", {
            username: "Real Player",
            public_uid: "H0M4N001",
            house_bot: false
        }]
    ]);
    const inserted = [];
    const store = {
        async getAccount(id) {
            return accountsById.get(id) || null;
        },
        async getMute() {
            return null;
        },
        async insertMessage({ userId, username, body, kind }) {
            const row = {
                id: `db-${inserted.length + 1}`,
                user_id: userId,
                username,
                body,
                kind,
                created_at: new Date()
            };
            inserted.push(row);
            return row;
        },
        async pruneOlderThan() {}
    };
    const chat = new ChatService({ store });

    const posted = await chat.postHouseBotMessage({
        userId: "bot-1",
        text: "nice shot!"
    });
    check("E1 house message posts", posted.ok === true, posted.error);
    check("E2 public username is H plus public UID and HOUSE marker",
        posted.message.username === "HA1B2C3D4 · HOUSE",
        posted.message.username);
    check("E3 house flag and label are present",
        posted.message.houseBot === true &&
        posted.message.botLabel === "HOUSE");
    check("E4 public profile fields are stripped",
        posted.message.publicUid === null &&
        posted.message.avatar === null &&
        posted.message.rating === null &&
        posted.message.featuredBadge === null);
    check("E5 internal user id is absent from public JSON",
        !JSON.stringify(posted.message).includes("bot-1"));
    check("E6 database username is not renamed",
        inserted[0].username === "Liam Carter" &&
        inserted[0].user_id === "bot-1");

    const human = await chat.postHouseBotMessage({
        userId: "human-1",
        text: "hello"
    });
    check("E7 normal account cannot use house path",
        human.ok === false && human.error === "NOT_HOUSE_BOT",
        human.error);

    const missing = await chat.postHouseBotMessage({
        userId: "missing",
        text: "hello"
    });
    check("E8 missing account refused",
        missing.ok === false && missing.error === "PLAYER_NOT_FOUND");

    const link = await chat.postHouseBotMessage({
        userId: "bot-1",
        text: "look at https://spam.example"
    });
    check("E9 house content passes same validator",
        link.ok === false && link.error === "LINKS_NOT_ALLOWED",
        link.error);
}

section("F history rows receive the same override");

{
    const historyStore = {
        async pruneOlderThan() {},
        async listRecent() {
            return [
                {
                    id: "hist-bot",
                    user_id: "bot-1",
                    username: "Noah Bennett",
                    public_uid: "B2C3D4E5",
                    body: "gg",
                    kind: "message",
                    created_at: new Date(),
                    house_bot: true,
                    avatar: "eight",
                    rating: 1234,
                    featured_badge: "badge-1"
                },
                {
                    id: "hist-human",
                    user_id: "human-1",
                    username: "Real Player",
                    body: "hello",
                    kind: "message",
                    created_at: new Date(),
                    house_bot: false,
                    avatar: null,
                    rating: 1500,
                    featured_badge: null
                }
            ];
        }
    };
    const chat = new ChatService({ store: historyStore });
    const history = await chat.listRecent({});
    const bot = history.messages.find((m) => m.id === "hist-bot");
    const human = history.messages.find((m) => m.id === "hist-human");

    check("F1 history bot name is H plus UID and HOUSE marker",
        bot.username === "HB2C3D4E5 · HOUSE", bot.username);
    check("F2 history bot profile fields stripped",
        bot.houseBot === true &&
        bot.publicUid === null &&
        bot.avatar === null &&
        bot.rating === null &&
        bot.featuredBadge === null);
    check("F3 normal history row is not marked",
        human.houseBot === undefined &&
        human.username === "Real Player" &&
        human.rating === 1500);
}

section("G production SQL and server wiring guards");

{
    const chatSource = fs.readFileSync(
        new URL("../services/ChatService.js", import.meta.url),
        "utf8");
    const serverSource = fs.readFileSync(
        new URL("../server.js", import.meta.url),
        "utf8");
    const directorSource = fs.readFileSync(
        new URL("../bots/houseChatDirector.js", import.meta.url),
        "utf8");

    check("G1 account query selects house marker",
        chatSource.includes(
            "(lower(u.email) LIKE '%@8ball.bot') AS house_bot"));
    check("G2 house-only service method exists",
        chatSource.includes("async postHouseBotMessage("));
    check("G3 server starts the director with sweeps",
        serverSource.includes("startHouseChatDirector();"));
    check("G4 server stops the director on shutdown",
        serverSource.includes("stopHouseChatDirector();"));
    check("G5 director uses the @8ball.bot marker",
        directorSource.includes("HOUSE_BOT_EMAIL_DOMAIN"));
    check("G6 director never reads client text",
        !directorSource.includes("req.body") &&
        !directorSource.includes("socket.data"));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
