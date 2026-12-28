// QUICK CHAT (2026-12-08): six fixed phrases between two players at
// an online table. No text is typed, sent or received - an id goes
// to the server, an id comes back, and each client prints its own
// words for it.

import { readFileSync } from "node:fs";
import EmoteBar, { BUBBLE_MS } from "../EmoteBar.js";
import { EMOTES, EMOTE_COOLDOWN_MS, findEmote, emoteAllowed } from "../../../../shared/constants/Emotes.js";
import { makeDocument, allText } from "./ProgressionUiTestSupport.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const bar = read("../EmoteBar.js");
const main = read("../../main3d.js");
const server = read("../../../../server/server.js");
const theme = read("../arenaTheme.js");

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else { failed += 1; console.log("  FAIL", label, detail ? `- ${detail}` : ""); }
}

function make({ muted = false } = {}) {
    let now = 10_000;
    const timers = [];
    const ticker = { after: (ms, fn) => { const t = { ms, fn, on: true }; timers.push(t); return () => { t.on = false; }; } };
    const store = new Map(muted ? [["p3d.chat.muted", "1"]] : []);
    const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v) };
    const sent = [];
    const doc = makeDocument();
    doc.createTextNode = (text) => ({ textContent: text, children: [] });
    const b = new EmoteBar({ doc, onSend: (id) => sent.push(id), storage, now: () => now, ticker });
    const host = doc.createElement("div");
    b.mount(host);
    return { b, sent, timers, store, host, tick: (ms) => { now += ms; }, fire: () => { for (const t of timers.splice(0)) if (t.on) t.fn(); } };
}

console.log("A. the phrases");
check("A1 eight phrases + four emoji (Wave24-A), plain ids", EMOTES.length === 12 && EMOTES.every((e) => /^[a-z]{2,9}$/.test(e.id) && e.text.length <= 14));
check("A2 none of them can be read as an insult", !/noob|loser|easy|trash|bad|lol/i.test(EMOTES.map((e) => e.text).join(" ")));
check("A3 an id is looked up exactly", findEmote("nice").text === "Nice shot" && findEmote("NICE") === null && findEmote("constructor") === null && findEmote(5) === null && findEmote("<b>") === null);
check("A4 one phrase every three seconds", EMOTE_COOLDOWN_MS === 3000 && emoteAllowed(undefined, 0) && emoteAllowed(1000, 4000) && !emoteAllowed(1000, 3999));

console.log("B. the bar");
{
    const m = make();
    check("B1 hidden until an online match is on the table", m.b.active === false && !m.b.element.className.includes("--on"));
    m.b.toggle();
    check("B2 and cannot be opened while hidden", m.b.open === false);
    check("B3 no phrase can be sent while hidden", m.b.send("gl") === false && m.sent.length === 0);
    m.b.setActive(true);
    m.b.toggle();
    check("B4 in a match the button opens phrase+emoji list", m.b.element.className.includes("--open") && m.b.phraseButtons.length === 12 && allText(m.b.element).includes("Good luck"));
    m.b.phraseButtons[3].click(); // Step446 order: niceplay, excellent, gl, nice
    check("B5 a tap hands on the id, not the words, and closes the list", m.sent.join() === "nice" && m.b.open === false);
    check("B6 nothing is shown until the server relays it", !m.b.bubbleEl.className.includes("--on"));
    m.b.send("gg"); m.b.send("gl");
    check("B7 no second phrase inside the cooldown", m.sent.length === 1 && m.b.button.disabled === true);
    m.tick(EMOTE_COOLDOWN_MS); m.fire();
    check("B8 the button comes back, and the next phrase goes", m.b.button.disabled === false && m.b.send("gg") === true && m.sent.join() === "nice,gg");
    // Step460E: "hello" is a SAY HELLO preset id now; typed
    // words / unknown ids are still never handed on.
    check("B9 an id that is not on the list is never handed on", (m.tick(5000), m.b.send("you are bad") === false && m.b.send("<script>") === false) && m.sent.length === 2);
    check("B10 online: typing refuses (Batch F/G preset+emoji only)", m.b.freeTextAllowed === false && m.b.localMode === false && m.b.sendText("hi") === false);
    check("B10d local practice: keyboard+emoji work on-device (Step452F)", (() => { const l = make(); l.b.setLocalMode(true); l.b.toggle(); const opened = l.b.open === true && !!l.b.textInput; const typed = l.b.sendText("Nice shot!") === true && l.b.bubbleText === "You: Nice shot!"; l.tick(5000); const emoji = l.b.send("clap") === true || l.sent.length === 0; return opened && typed && emoji && l.sent.length === 0; })());
    check("B10b server eligibility can no longer enable typing", m.b.setFreeTextAllowed(true) === false && m.b.freeTextAllowed === false && m.b.sendText("hi") === false);
    m.b.setWatcherMode(true);
    check("B10c watcher can never type", m.b.freeTextAllowed === false && m.b.sendText("hi") === false);
    m.b.setWatcherMode(false);
    check("B11 nothing is written as markup", !/innerHTML|insertAdjacentHTML|outerHTML/.test(bar));
}

console.log("C. the bubble");
{
    const m = make();
    m.b.setActive(true);
    const who = { myId: "me", nameOf: (id) => (id === "them" ? "Rafi_88" : null) };
    check("C1 my own phrase, relayed by the server, shows as You", m.b.receive({ userId: "me", id: "nice" }, who) === true && m.b.bubbleText === "You: Nice shot" && m.b.bubbleEl.className.includes("--on"));
    // Decision 12 re-baseline: in-match quick chat masks the opponent.
    check("C2 the other player's shows their name masked", m.b.receive({ userId: "them", id: "gg" }, who) && m.b.bubbleText === "Raf###: Good game");
    check("C3 with no name it says Opponent", m.b.receive({ userId: "x", id: "gl" }, who) && m.b.bubbleText === "Opponent: Good luck");
    // Step460E re-baseline: the server relays a watcher's
    // phrase with userId:null (never who). The old pin used
    // a string id the server never sends, which hid that
    // receive() dropped every real watcher message.
    check("C3b a watcher's phrase says Watcher, never a name (§9)", m.b.receive({ userId: null, id: "nice", watcher: true }, who) && m.b.bubbleText === "Watcher: Nice shot");
    const before = m.b.bubbleText;
    check("C4 an id that is not on the list shows nothing", m.b.receive({ userId: "them", id: "you are bad" }, who) === false && m.b.bubbleText === before);
    check("C5 words in the payload are never shown", m.b.receive({ userId: "them", id: "gg", text: "<img src=x>" }, who) && m.b.bubbleText === "Raf###: Good game");
    check("C6 a long or odd name cannot break the bubble", m.b.receive({ userId: "them", id: "gg" }, { myId: "me", nameOf: () => "x".repeat(200) }) && m.b.bubbleText.length <= 30 + ": Good game".length);
    m.fire();
    check("C7 the bubble goes after a moment", BUBBLE_MS === 2600 && !m.b.bubbleEl.className.includes("--on"));
    check("C8 a malformed message shows nothing", m.b.receive(null, who) === false && m.b.receive({ id: "gg" }, who) === false);
    m.b.setActive(false);
    check("C9 nothing is shown once the match is over", m.b.receive({ userId: "them", id: "gg" }, who) === false);
}

console.log("D. mute");
{
    const m = make();
    m.b.setActive(true);
    const who = { myId: "me", nameOf: () => "Rafi_88" };
    check("D1 the switch says what it will do", m.b.muteButton.textContent === "Mute opponent's chat");
    m.b.muteButton.click();
    check("D2 muted: the other player's phrases are not shown", m.b.muted === true && m.b.receive({ userId: "them", id: "oops" }, who) === false && m.b.muteButton.textContent === "Show opponent's chat");
    check("D3 my own still are", m.b.receive({ userId: "me", id: "gl" }, who) === true);
    check("D4 the choice is kept on this device", m.store.get("p3d.chat.muted") === "1" && make({ muted: true }).b.muted === true);
    const broken = new EmoteBar({ doc: makeDocument(), storage: { getItem() { throw new Error("x"); }, setItem() { throw new Error("x"); } }, ticker: { after: () => () => {} } });
    check("D5 broken storage cannot break the bar", broken.muted === false && (broken.setMuted(true), broken.muted === true));
    check("D6 muting sends nothing to the server", !/onSend[^;]*mute/i.test(bar));
}

console.log("E. the server's relay");
{
    const i = server.indexOf('socket.on("pool:emote"');
    const body = server.slice(i, server.indexOf('socket.on("pool:chatEligibility"', i));
    check("E1 a seated player, or an admitted watcher of this match (§9 emote-only)", /const game = getPoolGame\(\(data \|\| \{\}\)\.matchId\);/.test(body) && /const seated = game\.isPlayer\(userId\);/.test(body) && /socket\.data\.watching === game\.matchId/.test(body) && /if \(!seated && !watchingThis\) \{\s*return;/.test(body));
    check("E2 the sender is the verified socket's user", /const userId = socket\.data\.userId;/.test(body) && !/[^.]data\.userId|\(data \|\| \{\}\)\.userId/.test(body));
    // Step460E: unknown id / cooldown now refuse honestly
    // to the sender instead of a silent drop.
    check("E3 only an id on the list", /const emote = findEmote\(\(data \|\| \{\}\)\.id\);/.test(body) && /MATCH_CHAT_UNKNOWN_REJECTION/.test(body));
    check("E4 at most one per cooldown, kept on the socket", /if \(!emoteAllowed\(socket\.data\.lastEmoteAt, now\)\) \{/.test(body) && /MATCH_CHAT_COOLDOWN_REJECTION/.test(body) && /socket\.data\.lastEmoteAt = now;/.test(body));
    // Wave 5 re-baseline: relayed through emitToMatch (seated
    // now, watchers on the broadcast delay) and a watcher's
    // emote carries no user id.
    check("E5 what is relayed is match, sender (seated only), list id and the watcher flag - no payload string", /emitToMatch\(game\.matchId, "pool:emote", \{\s*matchId: game\.matchId,\s*userId: seated \? userId : null,\s*id: emote\.id,\s*watcher: !seated\s*\}\);/.test(body));
    check("E6 it touches no game state, clock or money", !/game\.(rules|validateShot|beginShot|resolveShot)|armNextTurn|recordMatchActivity|settlePaidMatch|pgPool|wallet/i.test(body.replace(/\/\/.*$/gm, "")));
}

console.log("F. wired into the table");
check("F1 the button sends only the id, for the match on screen", /network\.socket\.emit\("pool:emote", \{\s*matchId: network\.matchId,\s*id\s*\}\);/.test(main) && !/emit\("pool:chatText"/.test(main));
check("F2 a relayed phrase for another match is ignored", /payload\.matchId !== network\.matchId/.test(main));
// Re-baselined 2026-12-15 (§9 spectate finish): watching now
// turns the bar ON in watcher mode (emote-only watchers), and
// off again when the watching ends or the result card shows.
// setActive(true): seated start + beginWatching + practice
// entry/re-apply + bot entry/re-apply (Step460E first-entry
// race: the entry set can run before emoteBar exists).
check("F3 online seated/watching active; practice/bot local (Step452F)", (main.match(/emoteBar\.setActive\(true\);/g) || []).length === 6 && (main.match(/emoteBar\.setLocalMode\(true\);/g) || []).length === 4 && /emoteBar\.setWatcherMode\(true\);/.test(main));
check("F4 hidden with the rest of the table off the table", /#app\.p3d-off-table \.p3d-emote,/.test(theme));
check("F5 practice code never learns about chat", !/emote/i.test(read("../../practice/PracticeMatch.js")));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
