// ============================================================
// MATCH CHAT PRESET-ONLY (Batch G, Sir 2026-12-22)
// ============================================================
//
// During a game, opponent chat is preset templates + emoji
// ONLY - no custom/free-text message, friend/clubmate
// included. This suite pins:
//   A  the shared policy refuses typing for every relation
//   B  the preset whitelist (6 phrases + 4 emoji, by id)
//   C  typed payloads are recognised and refused cleanly
//   D  the 3s rate limit is intact
//   E  the server.js handlers wire A-D in (source pins -
//      server.js binds a port at module scope, so it cannot
//      be imported; the verdicts themselves are A-D)
//   F  neighbour: friend DM + club chat free typing OUTSIDE
//      a match still works
//
// Run: node server/tests/MatchChatPresetOnlyTest.js

import { readFileSync } from "node:fs";
import {
    EMOTES, EMOTE_COOLDOWN_MS, findEmote, emoteAllowed,
    matchFreeTextAllowed
} from "../../shared/constants/Emotes.js";
import {
    matchChatHasFreeText, MATCH_CHAT_REJECTION,
    MATCH_CHAT_COOLDOWN_REJECTION,
    MATCH_CHAT_UNKNOWN_REJECTION
} from "../services/MatchChatPolicy.js";
import {
    HELLO_PRESETS, presetHelloId
} from "../../shared/constants/Emotes.js";
import ClubService from "../services/ClubService.js";
import {
    DirectMessageService, MemoryDirectMessageStore
} from "../services/DirectMessageService.js";

const server = readFileSync(
    new URL("../server.js", import.meta.url), "utf8");

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
console.log("\nMATCH CHAT PRESET-ONLY (Batch G)\n");

// A. policy: nobody types during a game
check("A1 stranger opponent: no typing",
    matchFreeTextAllowed({ seated: true }) === false);
check("A2 friend opponent: no typing (17 Dec exception gone)",
    matchFreeTextAllowed({ seated: true, isFriend: true }) === false);
check("A3 clubmate opponent: no typing",
    matchFreeTextAllowed({ seated: true, isClubmate: true }) === false);
check("A4 friend+clubmate opponent: still no typing",
    matchFreeTextAllowed({
        seated: true, isFriend: true, isClubmate: true
    }) === false);
check("A5 watcher: no typing, even if friend",
    matchFreeTextAllowed({
        seated: true, watcher: true, isFriend: true
    }) === false);
check("A6 no arguments: no typing",
    matchFreeTextAllowed() === false &&
    matchFreeTextAllowed(null) === false);

// B. the whitelist is the existing preset set, by id only
// Step460E re-baseline: Step446 Sir presets are eight
// phrases (niceplay/excellent added); this pin still named
// the old six and was failing before this batch.
check("B1 eight phrases + four emoji, exact ids",
    EMOTES.map((e) => e.id).join(",") ===
    "niceplay,excellent,gl,nice,unlucky,oops,thanks,gg,clap,fire,laugh,ball");
check("B2 preset phrase accepted by id",
    findEmote("nice")?.text === "Nice shot" &&
    findEmote("gl")?.text === "Good luck" &&
    findEmote("gg")?.text === "Good game");
check("B3 emoji accepted by id",
    findEmote("clap")?.text === "👏" &&
    findEmote("fire")?.text === "🔥" &&
    findEmote("laugh")?.text === "😅" &&
    findEmote("ball")?.text === "🎱");
check("B4 arbitrary words are not a preset",
    findEmote("you are bad") === null &&
    findEmote("Nice shot") === null &&
    findEmote("Ready when you are") === null);
// Step460E: SAY HELLO chips are presets by id, not typed.
check("B4b hello presets resolve by id, chips map to ids",
    HELLO_PRESETS.map((e) => e.id).join(",") ===
        "hello,havefun,ready" &&
    findEmote("hello")?.text === "Hello" &&
    findEmote("havefun")?.text === "Have fun" &&
    findEmote("ready")?.text === "Ready when you are" &&
    presetHelloId("Hello") === "hello" &&
    presetHelloId("Have fun") === "havefun" &&
    presetHelloId("Ready when you are") === "ready" &&
    presetHelloId("Good luck") === "gl" &&
    presetHelloId("typed abuse") === null &&
    presetHelloId(null) === null &&
    !EMOTES.some((e) => e.id === "hello"));
check("B5 id lookup is exact and typed",
    findEmote("NICE") === null && findEmote(5) === null &&
    findEmote({ $ne: 1 }) === null && findEmote(null) === null);

// C. typed payloads recognised + clean refusal
check("C1 typed text field recognised",
    matchChatHasFreeText({ matchId: "m", text: "hello" }) === true);
check("C2 typed words beside a valid preset id still refused",
    matchChatHasFreeText({ matchId: "m", id: "nice", text: "abuse" }) === true);
check("C3 message/body smuggling recognised",
    matchChatHasFreeText({ message: "hi" }) === true &&
    matchChatHasFreeText({ body: "hi" }) === true &&
    matchChatHasFreeText({ text: 42 }) === true);
check("C4 clean preset payload carries no typed words",
    matchChatHasFreeText({ matchId: "m", id: "nice" }) === false &&
    matchChatHasFreeText({ matchId: "m", id: "clap", text: "" }) === false &&
    matchChatHasFreeText(null) === false &&
    matchChatHasFreeText("hello") === false);
check("C5 refusal is clean: PRESET_ONLY, no echo of the words",
    MATCH_CHAT_REJECTION.reason === "PRESET_ONLY" &&
    /preset phrases and emoji only/.test(MATCH_CHAT_REJECTION.message) &&
    Object.keys(MATCH_CHAT_REJECTION).sort().join(",") === "message,reason" &&
    Object.isFrozen(MATCH_CHAT_REJECTION));

// D. rate limit intact
check("D1 one preset per 3 seconds, boundaries exact",
    EMOTE_COOLDOWN_MS === 3000 &&
    emoteAllowed(undefined, 0) === true &&
    emoteAllowed(1000, 3999) === false &&
    emoteAllowed(1000, 4000) === true);

// E. server.js wiring (source pins)
{
    const i = server.indexOf('socket.on("pool:emote"');
    const emote = server.slice(
        i, server.indexOf('socket.on("pool:chatEligibility"', i));
    const elig = server.slice(
        server.indexOf('socket.on("pool:chatEligibility"'),
        server.indexOf('socket.on("pool:chatText"'));
    const chatText = server.slice(
        server.indexOf('socket.on("pool:chatText"'),
        server.indexOf('socket.on("pool:rematch"'));

    check("E1 typed payload refused before any relay, sender only",
        emote.indexOf("matchChatHasFreeText(data)") !== -1 &&
        emote.indexOf("matchChatHasFreeText(data)") <
            emote.indexOf("findEmote((data || {}).id)") &&
        /socket\.emit\("pool:chatRejected", \{\s*matchId: game\.matchId, \.\.\.MATCH_CHAT_REJECTION\s*\}\);/.test(emote));
    // Step460E: unknown id / cooldown refuse honestly to
    // the seated/watching sender; never relayed either way.
    check("E2 unknown preset id refused to sender, never relayed",
        /const emote = findEmote\(\(data \|\| \{\}\)\.id\);\s*if \(!emote\) \{\s*socket\.emit\("pool:chatRejected", \{\s*matchId: game\.matchId,\s*\.\.\.MATCH_CHAT_UNKNOWN_REJECTION\s*\}\);\s*return;\s*\}/.test(emote) &&
        MATCH_CHAT_UNKNOWN_REJECTION.reason === "UNKNOWN_PRESET");
    check("E3 relay is still id-only (no payload string crosses)",
        /emitToMatch\(game\.matchId, "pool:emote", \{\s*matchId: game\.matchId,\s*userId: seated \? userId : null,\s*id: emote\.id,\s*watcher: !seated\s*\}\);/.test(emote) &&
        !/data\.text|\.message/.test(emote));
    check("E4 cooldown kept on the socket, set only on relay, refusal honest",
        /if \(!emoteAllowed\(socket\.data\.lastEmoteAt, now\)\) \{\s*socket\.emit\("pool:chatRejected", \{\s*matchId: game\.matchId,\s*\.\.\.MATCH_CHAT_COOLDOWN_REJECTION\s*\}\);\s*return;\s*\}/.test(emote) &&
        MATCH_CHAT_COOLDOWN_REJECTION.reason === "COOLDOWN" &&
        (emote.match(/socket\.data\.lastEmoteAt = now;/g) || []).length === 1 &&
        emote.indexOf("socket.data.lastEmoteAt = now;") >
            emote.indexOf("emoteAllowed(socket.data.lastEmoteAt, now)"));
    check("E5 eligibility always answers freeText:false, no relation lookup",
        /freeText: false/.test(elig) &&
        !/areMatchChatRelated|friendships|club_members/.test(elig) &&
        !server.includes("areMatchChatRelated"));
    check("E6 pool:chatText only refuses: seated/watching get PRESET_ONLY, nothing relayed",
        /if \(!game \|\| \(!game\.isPlayer\(userId\) &&\s*socket\.data\.watching !== game\.matchId\)\) return;/.test(chatText) &&
        /socket\.emit\("pool:chatRejected", \{\s*matchId: game\.matchId, \.\.\.MATCH_CHAT_REJECTION\s*\}\);/.test(chatText) &&
        !/emitToMatch|validateBody|lastEmoteAt/.test(chatText));
}

// F. neighbour: free typing outside a match still works
{
    const store = new MemoryDirectMessageStore();
    store.addUser("a", "Alice");
    store.addUser("b", "Bob");
    store.addFriendship("a", "b");
    const dm = new DirectMessageService({ store });
    const sent = await dm.sendMessage({
        userId: "a", username: "Bob",
        text: "typed friend hello, free text still works"
    });
    check("F1 friend DM free typing still works",
        sent.ok === true &&
        sent.message.body === "typed friend hello, free text still works");

    const accounts = new Map([
        ["owner", { username: "Owner", level: 10,
            created_at: new Date("2026-01-01"), matches_played: 99 }],
        ["mate", { username: "Mate", level: 10,
            created_at: new Date("2026-01-01"), matches_played: 99 }]
    ]);
    const clubs = new ClubService({
        getAccount: async (id) => accounts.get(id) || null
    });
    const made = clubs.createClub(
        { ownerId: "owner", name: "Preset Breakers" });
    clubs.joinClub(made.club.id, "mate");
    const posted = await clubs.postChat(
        made.club.id, "mate",
        "typed club hello, free text still works");
    check("F2 club chat free typing still works",
        posted.ok === true &&
        posted.message.body === "typed club hello, free text still works");
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
