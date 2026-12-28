// Step460E cycle28 batch E: board chat/message send fix.
// Sir: board message/chat not going properly. Root causes
// found by actually sending (probe-before.json in QA):
// 1 Watcher phrases never showed: server relays them with
//   userId:null (never who), EmoteBar.receive demanded a
//   string id and dropped every one, own included. The old
//   pin used a string id the server never sends.
// 2 SAY HELLO never arrived: chips sent as typed
//   pool:chatText {text} (server refuses typed, PRESET_ONLY),
//   the queue drained only in beginWatching (never my own
//   match), lounge chips wired to nothing, and no
//   pool:chatRejected listener existed - all silent.
// 3 Practice/bot first entry: local chat mode was set
//   before ensureEngine(), when emoteBar may not exist yet;
//   the HUD chat button then stayed dead all game.
// 4 Silent send failures: cooldown gated even opening the
//   panel, a missing/disconnected socket no-opped while
//   the cooldown was consumed, unknown-id/cooldown server
//   drops were silent, and no relay-ack meant a lost send
//   looked exactly like a delivered one.
// Fix: preset ids for hello chips, drain at match start,
// watcher-null receive, honest wait/not-sent/rejected
// bubbles, relay-ack timeout handing the cooldown back,
// server UNKNOWN_PRESET/COOLDOWN refusals (seated/watching
// sender only; stranger still silence), practice/bot
// re-apply after the engine exists. Online preset+emoji
// only; typed payloads still refused server-side;
// Practice/local typed+emoji on-device only. Money OFF.
// Run: node src/game3d/ui/tests/Step460ETest.js
import { readFileSync } from "node:fs";
import EmoteBar, { SEND_ACK_MS } from "../EmoteBar.js";
import {
    EMOTES, HELLO_PRESETS, findEmote, presetHelloId,
    emoteAllowed
} from "../../../../shared/constants/Emotes.js";
import {
    matchChatHasFreeText, MATCH_CHAT_REJECTION,
    MATCH_CHAT_COOLDOWN_REJECTION,
    MATCH_CHAT_UNKNOWN_REJECTION
} from "../../../../server/services/MatchChatPolicy.js";
import { makeDocument } from "./ProgressionUiTestSupport.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const main = read("../../main3d.js");
const server = read("../../../../server/server.js");
const lounge = read("../MissingScreensLazy.js");
const venues = read("../ProtoVenues.js");

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else {
        failed += 1;
        console.log("  FAIL", label, detail ? `- ${detail}` : "");
    }
}

function make(onSend) {
    let now = 10000;
    const timers = [];
    const doc = makeDocument();
    doc.createTextNode = (t) => ({ textContent: t, children: [] });
    const sent = [];
    const b = new EmoteBar({
        doc,
        onSend: onSend || ((id) => { sent.push(id); return true; }),
        storage: { getItem: () => null, setItem: () => {} },
        now: () => now,
        ticker: {
            after: (ms, fn) => {
                const t = { ms, fn, on: true };
                timers.push(t);
                return () => { t.on = false; };
            }
        }
    });
    b.mount(doc.createElement("div"));
    return {
        b, sent, timers,
        tick: (ms) => { now += ms; },
        fire: (ms) => {
            for (const t of timers.splice(0)) {
                if (t.on && (ms === undefined || t.ms === ms)) t.fn();
                else if (t.on) timers.push(t);
            }
        }
    };
}

// The server handler's verdict, from the real shared/policy
// functions (server.js binds a port, cannot be imported).
// Seated sender, one socket cooldown stamp.
function serverVerdict(data, lastAt, now) {
    if (matchChatHasFreeText(data)) {
        return { relay: null, rejected: MATCH_CHAT_REJECTION };
    }
    const emote = findEmote((data || {}).id);
    if (!emote) {
        return { relay: null, rejected: MATCH_CHAT_UNKNOWN_REJECTION };
    }
    if (!emoteAllowed(lastAt, now)) {
        return { relay: null, rejected: MATCH_CHAT_COOLDOWN_REJECTION };
    }
    return {
        relay: {
            matchId: data.matchId, userId: "me",
            id: emote.id, watcher: false
        },
        rejected: null
    };
}

console.log("A. online preset + emoji actually send and show");
{
    const a = make(); a.b.setActive(true);
    const other = make(); other.b.setActive(true);
    check("A1 preset tap hands on id only",
        a.b.send("nice") === true && a.sent.join() === "nice");
    const v = serverVerdict(
        { matchId: "m1", id: a.sent[0] }, undefined, 10000);
    check("A2 server relays id-only payload",
        v.relay && v.relay.id === "nice" &&
        !("text" in v.relay) && v.rejected === null);
    check("A3 sender bubble appears on relay (ack)",
        a.b.receive(v.relay, { myId: "me" }) === true &&
        a.b.bubbleText === "You: Nice shot" &&
        a.b.bubbleEl.className.includes("--on"));
    check("A4 opponent bubble appears, name masked",
        other.b.receive(v.relay,
            { myId: "them", nameOf: () => "Rafi_88" }) === true &&
        other.b.bubbleText === "Raf###: Nice shot");
    a.tick(3000); a.fire(3000);
    check("A5 emoji sends after cooldown",
        a.b.send("fire") === true && a.sent[1] === "fire" &&
        a.b.receive(
            { userId: "me", id: "fire", watcher: false },
            { myId: "me" }) === true &&
        a.b.bubbleText === "You: 🔥");
    check("A6 every panel preset+emoji is a server preset",
        EMOTES.length === 12 &&
        EMOTES.every((e) => findEmote(e.id) === e));
}

console.log("B. watcher send shows (root cause 1)");
{
    const seated = make(); seated.b.setActive(true);
    check("B1 watcher relay userId:null shows as Watcher",
        seated.b.receive(
            { userId: null, id: "gg", watcher: true },
            { myId: "me" }) === true &&
        seated.b.bubbleText === "Watcher: Good game");
    const watcher = make();
    watcher.b.setWatcherMode(true);
    watcher.b.setLocalMode(false);
    watcher.b.setActive(true);
    check("B2 watcher can send preset, own relay shows",
        watcher.b.send("clap") === true &&
        watcher.sent.join() === "clap" &&
        watcher.b.receive(
            { userId: null, id: "clap", watcher: true },
            { myId: "w-me" }) === true &&
        watcher.b.bubbleText === "Watcher: 👏");
    check("B3 watcher typing still refused",
        watcher.b.sendText("coach: aim left") === false);
    check("B4 seated phrase without sender id still dropped",
        seated.b.receive({ id: "gg" }, { myId: "me" }) === false &&
        seated.b.receive(
            { userId: null, id: "gg", watcher: false },
            { myId: "me" }) === false);
    check("B5 muted: watcher phrase hidden like opponent's",
        (seated.b.setMuted(true),
            seated.b.receive(
                { userId: null, id: "nice", watcher: true },
                { myId: "me" }) === false));
}

console.log("C. typed payloads refused, honest error (online)");
{
    const v = serverVerdict(
        { matchId: "m1", text: "typed abuse" }, undefined, 10000);
    check("C1 typed pool:emote payload refused PRESET_ONLY",
        v.relay === null &&
        v.rejected.reason === "PRESET_ONLY");
    const v2 = serverVerdict(
        { matchId: "m1", id: "nice", text: "abuse" },
        undefined, 10000);
    check("C2 typed beside valid id still refused",
        v2.relay === null && v2.rejected.reason === "PRESET_ONLY");
    const v3 = serverVerdict(
        { matchId: "m1", id: "you are bad" }, undefined, 10000);
    check("C3 unknown id refused UNKNOWN_PRESET, not silent",
        v3.relay === null &&
        v3.rejected.reason === "UNKNOWN_PRESET");
    const v4 = serverVerdict(
        { matchId: "m1", id: "nice" }, 9000, 10000);
    check("C4 server cooldown refused COOLDOWN, not silent",
        v4.relay === null && v4.rejected.reason === "COOLDOWN");
    const a = make(); a.b.setActive(true); a.b.send("nice");
    check("C5 rejection bubble shows server words, retry freed",
        a.b.showRejected(MATCH_CHAT_REJECTION.message) === true &&
        a.b.bubbleText ===
            "Chat: Not sent. Presets & emoji only." &&
        a.b.send("gg") === true);
    const c = make(); c.b.setActive(true); c.b.send("nice");
    check("C6 cooldown rejection keeps the cooldown",
        c.b.showRejected(MATCH_CHAT_COOLDOWN_REJECTION.message,
            { keepCooldown: true }) === true &&
        c.b.send("gg") === false);
    check("C7 client never emits typed match text",
        !/emit\("pool:chatText"/.test(main) &&
        /on\("pool:chatRejected"/.test(main));
    check("C8 server stranger gate before any refusal",
        (() => {
            const i = server.indexOf('socket.on("pool:emote"');
            const body = server.slice(i,
                server.indexOf('socket.on("pool:chatEligibility"', i));
            return body.indexOf("if (!seated && !watchingThis)") <
                body.indexOf("MATCH_CHAT_UNKNOWN_REJECTION") &&
                /MATCH_CHAT_COOLDOWN_REJECTION/.test(body);
        })());
}

console.log("D. SAY HELLO presets (root cause 2)");
{
    check("D1 chips map to preset ids, typed words to null",
        presetHelloId("Good luck") === "gl" &&
        presetHelloId("Have fun") === "havefun" &&
        presetHelloId("Hello") === "hello" &&
        presetHelloId("Ready when you are") === "ready" &&
        presetHelloId("anything typed") === null);
    check("D2 hello ids relay + bubble like any preset",
        HELLO_PRESETS.every((p) => {
            const v = serverVerdict(
                { matchId: "m1", id: p.id }, undefined, 10000);
            return v.relay && v.relay.id === p.id;
        }));
    const a = make(); a.b.setActive(true);
    check("D3 hello bubble text resolves",
        a.b.send("hello") === true &&
        a.b.receive({ userId: "me", id: "hello", watcher: false },
            { myId: "me" }) === true &&
        a.b.bubbleText === "You: Hello");
    check("D4 panel keeps Sir's 8+4 (hello not a panel button)",
        a.b.phraseButtons.length === 12 &&
        !EMOTES.some((e) => e.id === "hello"));
    check("D5 queue holds id, drains at match start via bar",
        /pendingPresetHello = presetHelloId\(text\);/.test(main) &&
        (() => {
            const i = main.indexOf("function startNetworkMatch");
            const s = main.slice(i,
                main.indexOf("function bindTerminalReturn", i));
            return s.includes("emoteBar.send(helloId)");
        })());
    check("D6 watching never drains my hello",
        (() => {
            const i = main.indexOf("function beginWatching");
            const s = main.slice(i,
                main.indexOf("function stopWatching", i));
            return !s.includes("pendingPresetHello = null") &&
                !s.includes("pool:chatText");
        })());
    check("D7 lounge chips wired to the queue",
        /options\.onPresetHello\(text\)/.test(lounge) &&
        (main.match(/onPresetHello:/g) || []).length === 2 &&
        /"SAY HELLO/.test(venues));
}

console.log("E. Practice/local typed + emoji (root cause 3)");
{
    const sent = [];
    const a = make((id) => { sent.push(id); return true; });
    a.b.setLocalMode(true);
    a.b.toggle();
    check("E1 local panel opens with keyboard row",
        a.b.open === true && !!a.b.textInput);
    check("E2 typed message shows as own bubble, unsent",
        a.b.sendText("hello table") === true &&
        a.b.bubbleText === "You: hello table" &&
        sent.length === 0);
    check("E3 local emoji + preset show on-device only",
        a.b.send("clap") === true &&
        a.b.bubbleText === "You: 👏" && sent.length === 0);
    a.tick(3000); a.fire(3000);
    check("E4 local preset after cooldown",
        a.b.send("gl") === true &&
        a.b.bubbleText === "You: Good luck" && sent.length === 0);
    check("E5 practice/bot re-apply local chat after engine",
        (main.match(/emoteBar\.setLocalMode\(true\);/g) || [])
            .length === 4 &&
        (() => {
            const i = main.indexOf("async function startPractice");
            const s = main.slice(i,
                main.indexOf("async function startBotMatch", i));
            return s.indexOf("practice.start(level") <
                s.lastIndexOf("setLocalMode(true)");
        })());
    const online = make(); online.b.setActive(true);
    check("E6 online typed still refused client-side",
        online.b.sendText("hi") === false &&
        online.sent.length === 0);
}

console.log("F. honest failure states (root cause 4)");
{
    const dead = make(() => false); dead.b.setActive(true);
    dead.b.toggle();
    check("F1 no socket: not-sent bubble, panel stays, no cooldown",
        dead.b.send("nice") === false &&
        dead.b.bubbleText === "Chat: Not sent. Try again." &&
        dead.b.open === true &&
        dead.b.send("nice") === false);
    const boom = make(() => { throw new Error("gone"); });
    boom.b.setActive(true);
    check("F2 throwing send is a shown failure, not a success",
        boom.b.send("nice") === false &&
        boom.b.bubbleText === "Chat: Not sent. Try again.");
    const a = make(); a.b.setActive(true);
    a.b.send("nice");
    check("F3 panel opens during cooldown (was dead tap)",
        (a.b.toggle(), a.b.open === true));
    check("F4 cooldown tap says wait, sends nothing",
        a.b.send("gg") === false && a.sent.join() === "nice" &&
        a.b.bubbleText === "Chat: Wait a moment\u2026");
    const lost = make(); lost.b.setActive(true);
    lost.b.send("nice");
    lost.fire(SEND_ACK_MS);
    check("F5 no relay in ack window: not-sent + retry freed",
        SEND_ACK_MS === 4000 &&
        lost.b.bubbleText === "Chat: Not sent. Try again." &&
        lost.b.send("gg") === true);
    const ok = make(); ok.b.setActive(true);
    ok.b.send("nice");
    ok.b.receive({ userId: "me", id: "nice", watcher: false },
        { myId: "me" });
    ok.fire(SEND_ACK_MS);
    check("F6 relayed send never flips to not-sent",
        ok.b.bubbleText === "You: Nice shot");
    check("F7 onSend reports wire truth (connected check)",
        /network\.socket\.connected === false/.test(main) &&
        /return true;\s*\},\s*\/\/ Typed text/.test(main));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
