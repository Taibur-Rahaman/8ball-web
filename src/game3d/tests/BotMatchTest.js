// ============================================================
// A BOT MATCH FROM THE PRACTICE QUEUE (2026-12-13)
// ============================================================
//
// BotMatch runs a free game against a server-matched bot on the
// real GameplayScene, headless here, with a hand-driven clock:
//
//   A  starting: refused without a bot payload, a match id or a
//      level, and while a real match holds the table; the seats
//      are the player's name and the BOT'S name (never
//      "COMPUTER", never "BOT"), the line above the table reads
//      only "Practice mode" (decision 9), and the exit leads
//      out to the lobby
//   B  the bot's turn: it waits for the balls, takes its time,
//      swings the aim round, strikes through the game's own
//      stroke — and only ever on its own turn; the person's
//      controls are shut while it plays and open again after
//   C  the player's shots are observed so the bot can adapt —
//      once per resolved player shot, and never misread from the
//      bot's own pots
//   D  the rack ends: the winner is reported ONCE, with the
//      right user id on either side, and never again
//   E  stopping: everything handed back as an ordinary table, no
//      timer left behind; refused while a real match holds it
//   F  the wiring: main3d starts the bot game from the shell's
//      BOT_FILLED slot, lazily, and the lobby queue button names
//      no AI and carries no disclosure (decision 9)
//   G  the activity heartbeat (Step 175): once at start, then
//      once per interval while live, never after stop - so the
//      server's stale cleanup ages idleness, not match age
//
// Run: node src/game3d/tests/BotMatchTest.js

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as THREE from "three";

import GameplayScene from "../gameplay/GameplayScene.js";
import BotMatch, {
    PLAYER_SEAT,
    BOT_SEAT,
    BOT_MATCH_ACTIVITY_INTERVAL_MS,
    botMatchTag
} from "../bots/BotMatch.js";
import { describeTable, planShot } from "../practice/PracticeAI.js";
import { BOT_MIN_SHOT_DELAY_MS } from "../bots/botPersonas.js";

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

function seeded(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

async function quietly(fn) {
    const log = console.log;
    const warn = console.warn;
    console.log = () => {};
    console.warn = () => {};
    try {
        return await fn();
    } finally {
        console.log = log;
        console.warn = warn;
    }
}

// ---- a clock the test turns by hand ----
const timers = [];
let clock = 0;
let nextId = 1;

const schedule = (fn, ms) => {
    const t = { id: nextId++, at: clock + ms, fn };
    timers.push(t);
    return t;
};

const cancel = (t) => {
    const i = timers.indexOf(t);
    if (i >= 0) timers.splice(i, 1);
};

function advance(ms) {
    const end = clock + ms;
    for (;;) {
        timers.sort((a, b) => a.at - b.at || a.id - b.id);
        const t = timers[0];
        if (!t || t.at > end) break;
        timers.shift();
        clock = t.at;
        t.fn();
    }
    clock = end;
}

console.log("\nBOT MATCH FROM THE PRACTICE QUEUE\n");

const g = await quietly(() => GameplayScene.create({ scene: new THREE.Scene() }));

// The person's stand-in: plays its own turn at once, as a good
// player would, and never through takeShot() - so every takeShot()
// below is the bot's.
const strokes = [];
const takeShot = g.takeShot.bind(g);
g.takeShot = () => {
    strokes.push(g.rules.currentPlayerId);
    return takeShot();
};

const MATCH_ID = "11111111-2222-3333-4444-555555555555";
const HUMAN_ID = "human-user-1";
const BOT_ID = "bot-user-1";
const BOT = {
    botId: "bot-steady-bronze-123",
    username: "RahimRocks42",
    aiLevel: "MEDIUM",
    persona: "STEADY"
};

const reports = [];
let left = 0;

function makeBotMatch(overrides = {}) {
    return new BotMatch({
        gameplay: g,
        matchId: MATCH_ID,
        bot: BOT,
        humanUserId: HUMAN_ID,
        botUserId: BOT_ID,
        playerName: "javed_pool",
        onGameOver: (r) => { reports.push(r); },
        onLeave: () => { left += 1; },
        schedule,
        cancel,
        random: seeded(5),
        ...overrides
    });
}

let botMatch = makeBotMatch();

/** One frame: the clock, then the table. */
function frame() {
    advance(1000 / 60);
    g.step(1 / 60);
}

function personPlays() {
    const t = describeTable(g);
    if (t.ballInHand) {
        // Put it back where it is, or anywhere the game accepts.
        let done = g.placeCueBall({ x: t.cue.x, z: t.cue.z }).placed;
        for (let z = 2.6; !done && z < 4.4; z += 0.3) {
            for (let x = -1.8; !done && x <= 1.8; x += 0.3) {
                done = g.placeCueBall({ x, z }).placed;
            }
        }
    }
    const plan = planShot(describeTable(g), { level: "HARD", random: seeded(11 + g.rules.shotCount) });
    g.aim.direction.set(plan.direction.x, 0, plan.direction.z).normalize();
    g.shot.setEnglish(plan.englishX, plan.englishY);
    g.shot.setCalledPocket(plan.calledPocket);
    g.contacts.reset();
    return g.takeShotInstant(plan.power);
}

// ============================================================
console.log("  -- A. starting --");
// ============================================================

{
    check("A0 refused without a bot payload",
        makeBotMatch({ bot: null }).start() === false);

    check("A0b refused without a match id",
        makeBotMatch({ matchId: null }).start() === false);

    check("A0c refused without an AI level",
        makeBotMatch({ bot: { ...BOT, aiLevel: null } }).start() === false);

    const started = await quietly(() => botMatch.start());

    check("A1 a bot match starts",
        started === true && botMatch.active === true);

    // Decision 12 re-baseline: the bot seat shows its human name
    // masked exactly like a human opponent; my seat stays whole.
    check("A2 the seats are named: the player whole, and the BOT'S " +
        "name masked — never COMPUTER, never BOT",
        g.rules.players[0].name === "javed_pool" &&
        g.rules.players[1].name === "Rah###" &&
        !/bot|computer/i.test(g.rules.players[1].name) &&
        g.rules.players[1].name.length <= 30);

    check("A2b and the line above the table reads only Practice mode (decision 9)",
        botMatchTag("MEDIUM") === "Practice mode" &&
        botMatchTag("PRO") === "Practice mode" &&
        botMatchTag(null) === "Practice mode");

    check("A3 this screen is seat 1 and the person breaks",
        g.localSeat === PLAYER_SEAT && g.rules.currentPlayerId === PLAYER_SEAT &&
        g.rules.state === "BREAK");

    check("A4 the turn gate is fitted and open on the person's turn",
        typeof g.inputGate === "function" && g._humanMayAct() === true);

    check("A5 the exit leads out of the bot match, not to a forfeit",
        typeof g.onExitRequested === "function" && g.requestExit() === "delegated" &&
        left === 1 && botMatch.active === false);

    // A real match on the table.
    g.net = { matchId: "match-1", disconnect() {} };

    check("A6 refused while a real match holds the table",
        makeBotMatch().start() === false && botMatch.active === false);

    g.net = null;

    await quietly(() => botMatch.start());
}

// ============================================================
console.log("\n  -- B. the bot's turn --");
// ============================================================

{
    let sawBotTurn = false;
    let gateShutOnItsTurn = true;
    let eightCallShut = true;
    let botShots = 0;
    let guard = 0;

    // Play until the bot has taken three shots or the game ends.
    while (!g.rules.gameOver && botShots < 3 && guard < 60 * 400) {

        guard += 1;

        if (g.rules.currentPlayerId === PLAYER_SEAT &&
            g.turn.getState() === "AIMING" && !g.rules.gameOver) {
            await quietly(() => personPlays());
        }

        if (g.rules.currentPlayerId === BOT_SEAT) {
            sawBotTurn = true;
            if (g._humanMayAct()) gateShutOnItsTurn = false;
            if (g._localMayShootEight()) eightCallShut = false;
        }

        const before = strokes.length;
        await quietly(() => frame());
        botShots += strokes.length - before;

    }

    check("B1 the bot gets a turn and takes its shots",
        sawBotTurn && botShots >= 1, `${botShots} shots`);

    check("B2 it only ever strikes on its own turn",
        strokes.length > 0 && strokes.every((seat) => seat === BOT_SEAT),
        JSON.stringify(strokes));

    check("B3 while it plays, the person cannot aim, charge, spin or place",
        gateShutOnItsTurn);

    check("B4 nor call a pocket for it", eightCallShut);

    check("B5 it planned what it played (lastPlan), with a direction and a power",
        botMatch.lastPlan && Number.isFinite(botMatch.lastPlan.shot.power) &&
        Math.abs(Math.hypot(botMatch.lastPlan.shot.direction.x,
            botMatch.lastPlan.shot.direction.z) - 1) < 1e-9);

    // It takes its time: from the moment it is its turn, no stroke
    // comes for less than the persona floor.
    await quietly(() => botMatch.start());
    strokes.length = 0;

    // The bot breaks this one: hand it the opening turn.
    g.rules.currentPlayerId = BOT_SEAT;

    let firstStrokeAt = null;
    const t0 = clock;
    for (let i = 0; i < 60 * 6 && firstStrokeAt === null; i += 1) {
        await quietly(() => frame());
        if (strokes.length > 0) firstStrokeAt = clock - t0;
    }

    check("B6 it looks at the table before it shoots (no instant strokes)",
        firstStrokeAt !== null && firstStrokeAt >= BOT_MIN_SHOT_DELAY_MS,
        `${firstStrokeAt} ms`);

    // Let the balls stop.
    for (let i = 0; i < 60 * 30 && g.turn.getState() !== "AIMING"; i += 1) {
        await quietly(() => frame());
    }

    check("B7 the person's controls open again on their turn",
        g.rules.currentPlayerId !== PLAYER_SEAT || g._humanMayAct() === true);
}

// ============================================================
console.log("\n  -- C. the player's shots are observed --");
// ============================================================

{
    await quietly(() => botMatch.start());

    // Count observations without changing the signal: wrap the
    // bot's own observePlayerShot and count the calls.
    let observed = 0;
    const observe = botMatch.bot.observePlayerShot.bind(botMatch.bot);
    botMatch.bot.observePlayerShot = (arg) => {
        observed += 1;
        return observe(arg);
    };

    // The player shoots until the turn passes to the bot (a pot
    // keeps the table, so this may take more than one shot).
    // After each shot, wait until the observation has fired — the
    // read happens on the driver's next 120 ms tick after the
    // balls settle, not on the frame the state returns to AIMING.
    let shots = 0;
    let guard = 0;
    while (g.rules.currentPlayerId === PLAYER_SEAT &&
        !g.rules.gameOver && shots < 3 && guard < 60 * 60) {
        guard += 1;
        const before = observed;
        await quietly(() => personPlays());
        shots += 1;
        let waited = 0;
        while (observed === before && waited < 60 * 10) {
            await quietly(() => frame());
            waited += 1;
        }
        // Let the turn settle before the next shot.
        for (let i = 0; i < 20; i += 1) await quietly(() => frame());
    }

    check("C1 the player's resolved shots are observed, once each",
        observed >= 1 && observed <= shots,
        `${observed} observations for ${shots} shots`);

    // Now the bot plays its turn: its own pots must never be
    // misread as the player's.
    const observedAfterPlayer = observed;
    guard = 0;
    while (g.rules.currentPlayerId !== PLAYER_SEAT &&
        !g.rules.gameOver && guard < 60 * 60) {
        await quietly(() => frame());
        guard += 1;
    }
    // The turn is back with the player: let the table settle.
    for (let i = 0; i < 60 * 5; i += 1) {
        await quietly(() => frame());
    }

    check("C2 the bot's own shots are never counted as the player's",
        observed === observedAfterPlayer,
        `${observedAfterPlayer} -> ${observed}`);
}

// ============================================================
console.log("\n  -- D. the rack ends: report once --");
// ============================================================

{
    await quietly(() => botMatch.start());
    reports.length = 0;

    // The rack ends with the player winning. The rules fields are
    // set directly: the report path, not the physics, is under
    // test here.
    g.rules.winner = PLAYER_SEAT;
    g.rules.gameOver = true;

    for (let i = 0; i < 60 * 5; i += 1) {
        await quietly(() => frame());
    }

    check("D1 a player win reports once, with the human's user id",
        reports.length === 1 &&
        reports[0].matchId === MATCH_ID &&
        reports[0].winnerUserId === HUMAN_ID &&
        reports[0].winnerSeat === PLAYER_SEAT &&
        reports[0].won === true,
        JSON.stringify(reports));

    // A second report never follows, however long the table sits.
    for (let i = 0; i < 60 * 5; i += 1) {
        await quietly(() => frame());
    }

    check("D2 the report is not repeated",
        reports.length === 1);

    // And a bot win reports the bot's user id.
    await quietly(() => botMatch.start());
    reports.length = 0;
    g.rules.winner = BOT_SEAT;
    g.rules.gameOver = true;

    for (let i = 0; i < 60 * 5; i += 1) {
        await quietly(() => frame());
    }

    check("D3 a bot win reports once, with the bot seat's user id",
        reports.length === 1 &&
        reports[0].winnerUserId === BOT_ID &&
        reports[0].winnerSeat === BOT_SEAT &&
        reports[0].won === false,
        JSON.stringify(reports));
}

// ============================================================
console.log("\n  -- E. stopping --");
// ============================================================

{
    await quietly(() => botMatch.start());
    await quietly(() => personPlays());
    for (let i = 0; i < 20; i += 1) await quietly(() => frame());

    const stopped = await quietly(() => botMatch.stop());

    check("E1 stop() ends the game", stopped === true && botMatch.active === false);

    check("E2 the seats get their ordinary names back",
        g.rules.players[0].name === "Player 1" && g.rules.players[1].name === "Player 2");

    check("E3 no seat, no gate, no exit hook is left on the table",
        g.localSeat === null && g.inputGate === null && g.onExitRequested === null &&
        g._humanMayAct() === true);

    check("E4 no timer of its own is left running",
        timers.length === 0, `${timers.length} left`);

    check("E5 the table is a fresh rack for whatever comes next",
        g.rules.state === "BREAK" && g.rules.shotCount === 0 &&
        g.rules.pottedBalls.length === 0 && !g.rules.gameOver);

    check("E6 stopping twice is harmless", botMatch.stop() === false);

    // A real match arriving mid-bot-match: stop() must not rack
    // the board under it.
    await quietly(() => botMatch.start());
    let resets = 0;
    const reset = g.resetGame.bind(g);
    g.resetGame = () => { resets += 1; return reset(); };
    g.net = { matchId: "match-2", disconnect() {} };
    await quietly(() => botMatch.stop());
    g.net = null;
    g.resetGame = reset;

    check("E7 when a real match has taken the table, stop() leaves its board alone",
        resets === 0);
}

// ============================================================
console.log("\n  -- F. the wiring --");
// ============================================================

{
    const main = read("../main3d.js");
    const shell = read("../ui/AppShell.js");
    const lobby = read("../ui/LobbyView.js");

    check("F1 main3d starts the bot game from the shell's slot",
        /shell\.onBotMatchFound\s*=/.test(main) &&
        /startBotMatch\(/.test(main));

    check("F2 the bot driver is lazily imported, not in the first download",
        /await import\("\.\/bots\/BotMatch\.js"\)/.test(main));

    check("F3 the lobby queue button names no AI and carries no disclosure (decision 9)",
        /PLAY PRACTICE ONLINE/.test(lobby) &&
        !/PLAY VS AI|BOT_MATCH_DISCLOSURE|BotDisclosure/.test(lobby));

    check("F4 AppShell handles the BOT_FILLED update and never sends a ready for it",
        /BOT_FILLED/.test(shell) && /onBotMatchFound/.test(shell) &&
        !/BOT_FILLED[\s\S]{0,400}_sendReadyOnce/.test(shell));

    check("F5 a bot match stops when a real match starts (main3d stops it first)",
        /botMatch && botMatch\.active/.test(main) ||
        /if \(botMatch/.test(main));

    check("F6 main3d wires the activity heartbeat to the network",
        /onActivity:/.test(main) &&
        /reportBotMatchActivity\(matchId\)/.test(main));
}

// ============================================================
console.log("\n  -- G. the activity heartbeat (Step 175) --");
// ============================================================

{
    check("G0 the heartbeat interval is one minute",
        BOT_MATCH_ACTIVITY_INTERVAL_MS === 60_000);

    const beats = [];
    let fakeNow = 1_000_000;
    const driver = makeBotMatch({
        onActivity: (r) => { beats.push(r); },
        now: () => fakeNow
    });

    await quietly(() => driver.start());
    advance(1000);

    check("G1 a heartbeat fires as the game starts, naming the match",
        beats.length === 1 && beats[0].matchId === MATCH_ID,
        JSON.stringify(beats));

    advance(5000);
    check("G2 no second heartbeat inside the interval",
        beats.length === 1, JSON.stringify(beats));

    fakeNow += BOT_MATCH_ACTIVITY_INTERVAL_MS;
    advance(1000);
    check("G3 the next heartbeat fires one interval later",
        beats.length === 2, JSON.stringify(beats));

    await quietly(() => driver.stop());
    fakeNow += BOT_MATCH_ACTIVITY_INTERVAL_MS * 5;
    advance(5000);
    check("G4 heartbeats stop with the game (the row ages out)",
        beats.length === 2, JSON.stringify(beats));
}

console.log(`\nBOT MATCH: ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
