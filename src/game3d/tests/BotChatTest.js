// ============================================================
// THE OPPONENT SAYS A LINE NOW AND THEN (Step 182)
// ============================================================
//
// pickBotChat's pre-set lines existed since the personas were
// built, tested in BotPersonasTest, but no production caller
// ever rendered one. BotMatch now says them - a greeting as
// the rack opens, a word for the person's pot, sympathy for
// their scratch or foul, and one at the end - through
// onBotChat, and main3d puts each line in the table's existing
// speech bubble (EmoteBar.showLocalLine, the quick-chat bubble
// with the button and list left hidden).
//
//   A  the greeting fires once, from the pre-set list
//   B  pots and fouls draw lines, at most one per cooldown;
//      misses, the opponent's own pots, a repeated verdict and
//      unknown events stay silent
//   C  the game-over line fires once, beside the report
//   D  no listener, no crash; a networked table is never spoken on
//   E  the bubble: masked name, mute honoured, bar stays hidden,
//      words painted as text
//   F  the wiring in main3d, and the factory it imports
//
// Run: node src/game3d/tests/BotChatTest.js

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import BotMatch, { createBotMatch } from "../bots/BotMatch.js";
import { BOT_CHAT_LINES, BOT_CHAT_COOLDOWN_MS } from "../bots/botPersonas.js";
import EmoteBar from "../ui/EmoteBar.js";
import { makeDocument } from "../ui/tests/ProgressionUiTestSupport.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => fs.readFileSync(path.join(HERE, rel), "utf8");

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

const ALL_LINES = Object.values(BOT_CHAT_LINES).flat();

// ---- a table just real enough, and a clock turned by hand ----
function fakeTable() {
    return {
        isNetworkMatch: false,
        localSeat: null,
        inputGate: null,
        localTurnClock: null,
        onExitRequested: null,
        rules: {
            players: [{ id: 1, name: "Player 1" }, { id: 2, name: "Player 2" }],
            currentPlayerId: 1,
            gameOver: false,
            winner: null,
            lastResult: null,
            openTable: true
        },
        hud: {
            setMatchInfo() {},
            setTournamentAvailable() {},
            setPracticeMode() {},
            closeExitSheet() {}
        },
        turn: { getState: () => "AIMING" },
        ballInHand: { active: false },
        resetGame() {}
    };
}

function makeMatch(overrides = {}) {
    const g = fakeTable();
    const said = [];
    const reports = [];
    const timers = [];
    let now = 1_000_000;
    const match = new BotMatch({
        gameplay: g,
        matchId: "match-1",
        bot: { username: "RahimRocks42", aiLevel: "MEDIUM", persona: "STEADY" },
        humanUserId: "human-1",
        botUserId: "bot-1",
        playerName: "javed_pool",
        onGameOver: (r) => reports.push(r),
        onBotChat: (line) => said.push(line),
        schedule: (fn) => { const t = { fn }; timers.push(t); return t; },
        cancel: (t) => {
            const i = timers.indexOf(t);
            if (i >= 0) timers.splice(i, 1);
        },
        random: () => 0,
        now: () => now,
        ...overrides
    });
    return {
        g, match, said, reports,
        advance: (ms) => { now += ms; },
        // One driver loop tick: run the oldest scheduled callback.
        tick: () => { const t = timers.shift(); if (t) t.fn(); }
    };
}

const verdict = (over = {}) => ({
    player: 1,
    pocketedBalls: [],
    cueBallScratch: false,
    foul: false,
    gameOver: false,
    ...over
});

console.log("\nBOT CHAT LINES AT THE PRACTICE TABLE\n");

// ============================================================
console.log("  -- A. the greeting --");
// ============================================================
const m = makeMatch();
// A verdict left over from an earlier game must not draw a line.
m.g.rules.lastResult = verdict({ pocketedBalls: [3] });
check("A1 the match starts", m.match.start() === true);
check("A2 one greeting, from the pre-set list, under the opponent's name",
    m.said.length === 1 && m.said[0].event === "GREETING" &&
    BOT_CHAT_LINES.GREETING.includes(m.said[0].text) &&
    m.said[0].name === "RahimRocks42",
    JSON.stringify(m.said));
m.tick(); m.tick();
check("A3 and only once - ticks and the stale verdict add nothing",
    m.said.length === 1, JSON.stringify(m.said));

// ============================================================
console.log("\n  -- B. pots, fouls, and the cooldown --");
// ============================================================
m.g.rules.lastResult = verdict({ pocketedBalls: [3] });
m.tick();
check("B1 a pot inside the greeting's cooldown is not applauded yet",
    m.said.length === 1);

m.advance(BOT_CHAT_COOLDOWN_MS + 1);
m.g.rules.lastResult = verdict({ pocketedBalls: [5] });
m.tick();
check("B2 after the cooldown a pot earns a pre-set word",
    m.said.length === 2 && m.said[1].event === "NICE_SHOT" &&
    BOT_CHAT_LINES.NICE_SHOT.includes(m.said[1].text),
    JSON.stringify(m.said));

m.g.rules.lastResult = verdict({ pocketedBalls: [7] });
m.tick();
check("B3 a second pot inside the cooldown stays silent",
    m.said.length === 2);

m.advance(BOT_CHAT_COOLDOWN_MS + 1);
m.tick();
check("B4 the same verdict read again never repeats a line",
    m.said.length === 2);

m.g.rules.lastResult = verdict({ cueBallScratch: true, foul: true });
m.tick();
check("B5 a scratch earns sympathy, from the pre-set list",
    m.said.length === 3 && m.said[2].event === "UNLUCKY" &&
    BOT_CHAT_LINES.UNLUCKY.includes(m.said[2].text),
    JSON.stringify(m.said));

m.advance(BOT_CHAT_COOLDOWN_MS + 1);
m.g.rules.lastResult = verdict({ foul: true });
m.tick();
check("B6 any other foul earns the same sympathy",
    m.said.length === 4 && m.said[3].event === "UNLUCKY");

m.advance(BOT_CHAT_COOLDOWN_MS + 1);
m.g.rules.lastResult = verdict();
m.tick();
check("B7 a plain miss is met with silence", m.said.length === 4);

m.g.rules.lastResult = verdict({ player: 2, pocketedBalls: [9] });
m.tick();
check("B8 the opponent does not applaud its own pot",
    m.said.length === 4);

check("B9 an unknown event is never spoken",
    m.match._say("TRASH_TALK") === false && m.said.length === 4);

check("B10 every line said came from the pre-set list, none of it free text",
    m.said.every((l) => ALL_LINES.includes(l.text) &&
        !/bot|\bai\b|artificial/i.test(l.text)));

// ============================================================
console.log("\n  -- C. the end of the rack --");
// ============================================================
m.advance(BOT_CHAT_COOLDOWN_MS + 1);
m.g.rules.lastResult = verdict({ pocketedBalls: [8], gameOver: true });
m.g.rules.gameOver = true;
m.g.rules.winner = 1;
m.tick();
check("C1 the game-ending pot draws the game-over line, not applause",
    m.said.length === 5 && m.said[4].event === "GOOD_GAME" &&
    BOT_CHAT_LINES.GOOD_GAME.includes(m.said[4].text),
    JSON.stringify(m.said));
check("C2 and the result is still reported once, as before",
    m.reports.length === 1 && m.reports[0].won === true);
m.tick(); m.tick();
check("C3 neither the line nor the report repeats",
    m.said.length === 5 && m.reports.length === 1);
m.match.stop();

// ============================================================
console.log("\n  -- D. no listener, and networked tables --");
// ============================================================
{
    const quiet = makeMatch({ onBotChat: null });
    let ok = true;
    try {
        quiet.match.start();
        quiet.advance(BOT_CHAT_COOLDOWN_MS + 1);
        quiet.g.rules.lastResult = verdict({ pocketedBalls: [3] });
        quiet.tick();
        quiet.match.stop();
    } catch {
        ok = false;
    }
    check("D1 with nobody listening the game runs on regardless", ok);
}
{
    const net = makeMatch();
    net.match.start();
    net.advance(BOT_CHAT_COOLDOWN_MS + 1);
    net.g.isNetworkMatch = true;
    net.g.rules.lastResult = verdict({ pocketedBalls: [3] });
    net.tick();
    check("D2 a networked table is never spoken on",
        net.said.length === 1 && net.said[0].event === "GREETING",
        JSON.stringify(net.said));
    net.g.isNetworkMatch = false;
    net.match.stop();
}

// ============================================================
console.log("\n  -- E. the bubble it lands in --");
// ============================================================
{
    const doc = makeDocument();
    doc.createTextNode = (text) => ({ textContent: text, children: [] });
    const store = new Map();
    const bar = new EmoteBar({
        doc,
        storage: {
            getItem: (k) => (store.has(k) ? store.get(k) : null),
            setItem: (k, v) => store.set(k, v)
        },
        ticker: { after: () => () => {} }
    });
    bar.mount(doc.createElement("div"));
    const line = BOT_CHAT_LINES.GREETING[0];
    check("E1 a local line shows in the bubble while the bar stays hidden",
        bar.active === false &&
        bar.showLocalLine(line, { name: "RahimRocks42" }) === true &&
        bar.bubbleText === `Rah###: ${line}` &&
        bar.bubbleEl.className.includes("--on") &&
        !bar.element.className.includes("--on"),
        bar.bubbleText);
    check("E2 empty and non-string lines show nothing",
        bar.showLocalLine("") === false &&
        bar.showLocalLine(null) === false &&
        bar.showLocalLine(42) === false);
    bar.setMuted(true);
    check("E3 the opponent-chat mute silences local lines too",
        bar.showLocalLine(line, { name: "RahimRocks42" }) === false);
    bar.setMuted(false);
    check("E4 words are painted as text, never markup",
        bar.showLocalLine("<b>hi</b>", { name: "RahimRocks42" }) === true &&
        bar.bubbleText === "Rah###: <b>hi</b>" &&
        !/innerHTML|insertAdjacentHTML|outerHTML/.test(read("../ui/EmoteBar.js")));
    bar.setActive(true);
    check("E5 a fresh online table starts with no stale bubble",
        !bar.bubbleEl.className.includes("--on"));
}

// ============================================================
console.log("\n  -- F. the wiring --");
// ============================================================
{
    const main = read("../main3d.js");
    const botMatch = read("../bots/BotMatch.js");
    check("F1 main3d hands each line to the existing bubble",
        /onBotChat: \(\{ text, name \}\) => \{/.test(main) &&
        /emoteBar\.showLocalLine\(text, \{ name \}\);/.test(main));
    // Step460E re-baseline: Step452F turned the bar ON
    // locally at a bot table (phrases/emoji/typing on
    // device); the old "stays off" pin was already failing
    // on step459. Nothing typed is relayed from here.
    check("F2 quick-chat bar is local at this table (Step452F)",
        /bot table chat is local like practice/.test(main) &&
        (main.match(/emoteBar\.setLocalMode\(true\);/g) || [])
            .length === 4);
    check("F3 BotMatch picks lines only through pickBotChat",
        /import \{ pickBotChat \} from "\.\/botPersonas\.js";/.test(botMatch) &&
        !/BOT_CHAT_LINES/.test(botMatch));
    const g = fakeTable();
    const driver = createBotMatch(g, {
        matchId: "match-1",
        bot: { username: "RahimRocks42", aiLevel: "MEDIUM", persona: "STEADY" },
        humanUserId: "human-1",
        botUserId: "bot-1"
    });
    check("F4 the factory main3d imports exists and builds the driver",
        driver instanceof BotMatch && driver.gameplay === g);
}

console.log(`\nBOT CHAT: ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
