// ============================================================
// A PRACTICE GAME AGAINST THE COMPUTER (2026-12-07)
// ============================================================
//
// PracticeMatch runs a free game on the real GameplayScene, headless
// here, with a hand-driven clock:
//
//   A  starting: names - the player's own username on their seat
//      once their profile answers - the seat, the turn gate, a
//      fresh rack
//   B  the computer's turn: it waits for the balls, takes its time,
//      swings the aim round, strikes through the game's own stroke -
//      and only ever on its own turn; the person's controls are shut
//      while it plays and open again after
//   C  stopping: everything handed back as an ordinary table, no
//      timer left behind; refused while a real match holds the table
//   D  the HUD: PLAY AGAIN and LOBBY, a free exit, YOU WIN /
//      COMPUTER WINS, and every word put back afterwards
//   E  the lobby: level buttons that ask for practice and
//      nothing else
//   F  main3d: a real match takes the table back first; the module
//      stays out of the first download; the username comes from
//      the profile without holding the game up
//
// Run: node src/game3d/tests/PracticeMatchTest.js

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as THREE from "three";

import GameplayScene from "../gameplay/GameplayScene.js";
import PracticeMatch, {
    PLAYER_SEAT,
    COMPUTER_SEAT,
    TICK_MS
} from "../practice/PracticeMatch.js";
import { describeTable, planShot } from "../practice/PracticeAI.js";
import { PRACTICE_LEVELS, practiceTag } from "../practice/practiceLevels.js";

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

console.log("\nPRACTICE AGAINST THE COMPUTER\n");

const g = await quietly(() => GameplayScene.create({ scene: new THREE.Scene() }));

// The person's stand-in: plays its own turn at once, as a good
// player would, and never through takeShot() - so every takeShot()
// below is the computer's.
const strokes = [];
const takeShot = g.takeShot.bind(g);
g.takeShot = () => {
    strokes.push(g.rules.currentPlayerId);
    return takeShot();
};

let left = 0;
const practice = new PracticeMatch({
    gameplay: g,
    onLeave: () => { left += 1; },
    schedule,
    cancel,
    random: seeded(5)
});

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
    check("A0 a level that does not exist starts nothing",
        practice.start("IMPOSSIBLE") === false && practice.active === false);

    const started = await quietly(() => practice.start("MEDIUM"));

    check("A1 a practice game starts", started === true && practice.active === true);

    check("A2 the seats are named: the player, and the computer - short enough " +
        "for a phone's player card",
        g.rules.players[0].name === "YOU" &&
        g.rules.players[1].name === "COMPUTER" &&
        g.rules.players[1].name.length <= 12);

    check("A2b and the level is on the line above the table",
        practiceTag("MEDIUM") === "PRACTICE · Medium" &&
        practiceTag("MODEL_HARD") === "PRACTICE · Hard" && practiceTag("nope") === "PRACTICE");

    // The player's username, once their profile answers (2026-12-07).
    const renamed = practice.setPlayerName("  javed_pool  ");
    const blank = practice.setPlayerName("   ");
    const long = "x".repeat(40);
    practice.setPlayerName(long);

    check("A2c the player's username goes on their seat: trimmed, at most 30 characters, " +
        "and a blank one changes nothing",
        renamed === true && blank === false &&
        g.rules.players[0].name === long.slice(0, 30) &&
        g.rules.players[1].name === "COMPUTER");

    const named = await quietly(() => practice.start("MEDIUM", { playerName: "javed_pool" }));

    check("A2d started with a username, the seat has it from the first frame",
        named === true && g.rules.players[0].name === "javed_pool");

    check("A3 this screen is seat 1 and the person breaks",
        g.localSeat === PLAYER_SEAT && g.rules.currentPlayerId === PLAYER_SEAT &&
        g.rules.state === "BREAK");

    check("A4 the turn gate is fitted and open on the person's turn",
        typeof g.inputGate === "function" && g._humanMayAct() === true);

    check("A5 the exit leads out of practice, not to a forfeit",
        typeof g.onExitRequested === "function" && g.requestExit() === "delegated" &&
        left === 1 && practice.active === false);

    await quietly(() => practice.start("MEDIUM"));
}

// ============================================================
console.log("\n  -- B. the computer's turn --");
// ============================================================

{
    let sawComputerTurn = false;
    let gateShutOnItsTurn = true;
    let eightCallShut = true;
    let computerShots = 0;
    let guard = 0;

    // Play until the computer has taken three shots or the game ends.
    while (!g.rules.gameOver && computerShots < 3 && guard < 60 * 400) {

        guard += 1;

        if (g.rules.currentPlayerId === PLAYER_SEAT &&
            g.turn.getState() === "AIMING" && !g.rules.gameOver) {
            await quietly(() => personPlays());
        }

        if (g.rules.currentPlayerId === COMPUTER_SEAT) {
            sawComputerTurn = true;
            if (g._humanMayAct()) gateShutOnItsTurn = false;
            if (g._localMayShootEight()) eightCallShut = false;
        }

        const before = strokes.length;
        await quietly(() => frame());
        computerShots += strokes.length - before;

    }

    check("B1 the computer gets a turn and takes its shots",
        sawComputerTurn && computerShots >= 1, `${computerShots} shots`);

    check("B2 it only ever strikes on its own turn",
        strokes.length > 0 && strokes.every((seat) => seat === COMPUTER_SEAT),
        JSON.stringify(strokes));

    check("B3 while it plays, the person cannot aim, charge, spin or place",
        gateShutOnItsTurn);

    check("B4 nor call a pocket for it", eightCallShut);

    check("B5 it planned what it played (lastPlan), with a direction and a power",
        practice.lastPlan && Number.isFinite(practice.lastPlan.shot.power) &&
        Math.abs(Math.hypot(practice.lastPlan.shot.direction.x,
            practice.lastPlan.shot.direction.z) - 1) < 1e-9);

    // It takes its time: from the moment it is its turn, no stroke
    // comes for at least the shortest think.
    await quietly(() => practice.start("HARD"));
    strokes.length = 0;

    // The computer breaks this one: hand it the opening turn.
    g.rules.currentPlayerId = COMPUTER_SEAT;

    let firstStrokeAt = null;
    const t0 = clock;
    for (let i = 0; i < 60 * 6 && firstStrokeAt === null; i += 1) {
        await quietly(() => frame());
        if (strokes.length > 0) firstStrokeAt = clock - t0;
    }

    check("B6 it looks at the table before it shoots (no instant strokes)",
        firstStrokeAt !== null && firstStrokeAt >= 800,
        `${firstStrokeAt} ms`);

    // Let the balls stop.
    for (let i = 0; i < 60 * 30 && g.turn.getState() !== "AIMING"; i += 1) {
        await quietly(() => frame());
    }

    check("B7 the person's controls open again on their turn",
        g.rules.currentPlayerId !== PLAYER_SEAT || g._humanMayAct() === true);
}

// ============================================================
console.log("\n  -- C. stopping --");
// ============================================================

{
    await quietly(() => practice.start("EASY"));
    await quietly(() => personPlays());
    for (let i = 0; i < 20; i += 1) await quietly(() => frame());

    const stopped = await quietly(() => practice.stop());

    check("C1 stop() ends the game", stopped === true && practice.active === false);

    check("C2 the seats get their ordinary names back",
        g.rules.players[0].name === "Player 1" && g.rules.players[1].name === "Player 2");

    check("C3 no seat, no gate, no exit hook is left on the table",
        g.localSeat === null && g.inputGate === null && g.onExitRequested === null &&
        g._humanMayAct() === true);

    check("C4 no timer of its own is left running",
        timers.length === 0, `${timers.length} left`);

    check("C5 the table is a fresh rack for whatever comes next",
        g.rules.state === "BREAK" && g.rules.shotCount === 0 &&
        g.rules.pottedBalls.length === 0 && !g.rules.gameOver);

    check("C6 stopping twice is harmless", practice.stop() === false);

    // A real match on the table.
    g.net = { matchId: "match-1", disconnect() {} };

    check("C7 refused while a real match holds the table",
        practice.start("HARD") === false && practice.active === false);

    g.net = null;

    // A real match arriving mid-practice: stop() must not rack the
    // board under it.
    await quietly(() => practice.start("HARD"));
    let resets = 0;
    const reset = g.resetGame.bind(g);
    g.resetGame = () => { resets += 1; return reset(); };
    g.net = { matchId: "match-2", disconnect() {} };
    await quietly(() => practice.stop());
    g.net = null;
    g.resetGame = reset;

    check("C8 when a real match has taken the table, stop() leaves its board alone",
        resets === 0);
}

// ============================================================
console.log("\n  -- D. the HUD --");
// ============================================================

function makeElement() {
    const classes = new Set();
    const el = {
        style: {}, children: [], listeners: {}, attributes: {},
        textContent: "", type: "",
        classList: {
            add: (c) => classes.add(c),
            remove: (c) => classes.delete(c),
            contains: (c) => classes.has(c),
            toggle: (c, on) => {
                const want = on === undefined ? !classes.has(c) : Boolean(on);
                if (want) classes.add(c); else classes.delete(c);
                return want;
            }
        },
        appendChild(child) { el.children.push(child); return child; },
        append(...c) { el.children.push(...c); },
        replaceChildren(...c) { el.children = [...c]; },
        addEventListener(type, fn) { (el.listeners[type] ||= []).push(fn); },
        removeEventListener() {},
        setAttribute(k, v) { el.attributes[k] = v; },
        remove() {},
        click() { for (const fn of el.listeners.click || []) fn(); }
    };
    Object.defineProperty(el, "className", {
        get: () => [...classes].join(" "),
        set: (v) => {
            classes.clear();
            String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
        }
    });
    return el;
}

const previousDocument = globalThis.document;
globalThis.document = {
    head: makeElement(),
    getElementById: () => null,
    createElement: () => makeElement(),
    addEventListener() {},
    removeEventListener() {}
};

{
    const { default: GameplayHUD, EXIT_COPY } = await import("../ui/GameplayHUD.js");

    let resetCalls = 0;
    let leaveCalls = 0;
    const hud = new GameplayHUD(makeElement(), { onReset: () => { resetCalls += 1; } });

    check("D0 the HUD builds against the shim", hud.available === true);

    check("D1 a real match keeps its words",
        hud.rematchBtn.textContent === "REMATCH" && hud.resetBtn.textContent === "RESET" &&
        hud.exitTitleEl.textContent === EXIT_COPY.match.title &&
        hud.exitGoBtn.textContent === "LEAVE AND LOSE");

    hud.setPracticeMode({ computerSeat: 2, onLeave: () => { leaveCalls += 1; } });

    // RE-BASELINED Step357b + Step446C: PLAY AGAIN / HOME;
    // practice tag shown (level name, no MODEL word once
    // GameplayHUD default label is patched by coordinator).
    check("D2 practice: PLAY AGAIN and HOME on the result, tagged",
        hud.rematchBtn.textContent === "PLAY AGAIN" &&
        hud.resetBtn.textContent === "HOME" &&
        hud.practiceTagEl.textContent.includes("PRACTICE"));

    check("D3 practice: leaving costs nothing and says so, in no danger red",
        hud.exitTitleEl.textContent === "LEAVE PRACTICE?" &&
        /Nothing is at stake/.test(hud.exitBodyEl.textContent) &&
        !/forfeit|pot/i.test(hud.exitBodyEl.textContent) &&
        hud.exitGoBtn.textContent === "LEAVE" &&
        !hud.exitGoBtn.classList.contains("p3d-btn--danger"));

    hud.resetBtn.click();

    check("D4 LOBBY leaves the practice; it does not reset the table",
        leaveCalls === 1 && resetCalls === 0);

    hud._renderGameOver({ gameOver: true, winner: 2, winnerName: "COMPUTER · HARD",
        foul: false, foulLabel: null });
    const computerWins = hud.overWinner.textContent;

    hud._renderGameOver({ gameOver: true, winner: 1, winnerName: "YOU",
        foul: false, foulLabel: null });
    const youWin = hud.overWinner.textContent;

    check("D5 the result reads COMPUTER WINS or YOU WON",
        computerWins === "COMPUTER WINS" && youWin === "YOU WON",
        `${computerWins} / ${youWin}`);

    hud._stripState = { text: "", hint: "", bad: false };
    hud._renderMatchLine({ currentPlayer: 2, localSeat: 1, gameOver: false });

    check("D6 the turn line names the computer on its turn",
        hud.matchTurn.textContent === "COMPUTER'S SHOT");

    hud.setPracticeMode(null);
    hud._renderGameOver({ gameOver: true, winner: 2, winnerName: "rahim",
        foul: false, foulLabel: null });
    hud._renderMatchLine({ currentPlayer: 2, localSeat: 1, gameOver: false });

    check("D7 and after practice every word is back for a real match",
        hud.rematchBtn.textContent === "REMATCH" && hud.resetBtn.textContent === "RESET" &&
        hud.exitTitleEl.textContent === EXIT_COPY.match.title &&
        hud.exitGoBtn.textContent === "LEAVE AND LOSE" &&
        hud.exitGoBtn.classList.contains("p3d-btn--danger") &&
        hud.overWinner.textContent === "RAHIM WINS" &&
        hud.matchTurn.textContent === "OPPONENT'S SHOT");

    hud.resetBtn.click();

    check("D8 and RESET is RESET again", resetCalls === 1 && leaveCalls === 1);
}

// ============================================================
console.log("\n  -- E. the lobby --");
// ============================================================

{
    function makeNode(tag) {
        const node = makeElement();
        node.tagName = String(tag).toUpperCase();
        return node;
    }

    const { default: LobbyView } = await import("../ui/LobbyView.js");

    const view = new LobbyView({
        authClient: { userId: "u1", accessToken: "t", logout() {} },
        walletClient: { async getMyWallet() { return { ok: false }; } },
        document: {
            head: makeNode("head"),
            createElement: (tag) => makeNode(tag),
            getElementById: () => null
        }
    });

    const asked = [];
    let played = 0;
    view.onPractice = (level) => asked.push(level);
    view.onPlay = () => { played += 1; };
    view.onTournamentPlay = () => { played += 1; };

    check("E1 the mode step has a practice row with the levels, in order",
        view.practiceEl && [...view.practiceButtons.keys()].join(",") ===
        PRACTICE_LEVELS.map((l) => l.id).join(","));

    for (const level of PRACTICE_LEVELS) {
        view.practiceButtons.get(level.id).click();
    }

    check("E2 each asks for practice at its level, and nothing else",
        asked.join(",") === PRACTICE_LEVELS.map((l) => l.id).join(",") && played === 0);

    check("E3 a level that is not one of the listed levels asks for nothing",
        view._onPracticeClicked("HARDEST") === false && asked.length === PRACTICE_LEVELS.length);

    view.selectMode("2x");
    const hiddenOnVenues = view.practiceEl.style.display === "none";
    view.showModes();

    check("E4 it belongs to the mode step: hidden among the venues, back with the modes",
        hiddenOnVenues && view.practiceEl.style.display === "");

    view.stopActivity?.();
}

globalThis.document = previousDocument;

// ============================================================
console.log("\n  -- F. main3d and the theme --");
// ============================================================

{
    const main = read("../main3d.js");

    check("F1 the practice module loads with the table, not in the first download",
        /import\("\.\/practice\/PracticeMatch\.js"\)/.test(main) &&
        !/^import[^;]*from\s+"\.\/practice\//m.test(main));

    const startAt = main.indexOf("function startNetworkMatch()");
    const body = main.slice(startAt, main.indexOf("function bindTerminalReturn()"));

    check("F2 a real match takes the table back from practice before it binds",
        body.indexOf("practice.stop()") > 0 &&
        body.indexOf("practice.stop()") < body.indexOf("gameplay.initializeNetwork("));

    check("F3 practice ends whenever its table leaves the screen",
        /practice && practice\.active &&\s*viewState\.getCurrentView\(\) !== VIEW\.MATCH\)\s*\{\s*practice\.stop\(\);/
            .test(main));

    check("F4 the lobby's buttons start it, and the table is shown",
        /lobbyView\.onPractice = \(level\) =>/.test(main) &&
        /practice\.start\(level[,)]/.test(main) &&
        /viewState\.show\(VIEW\.MATCH\)/.test(main.slice(main.indexOf("async function startPractice"))));

    const startBody = main.slice(main.indexOf("async function startPractice"),
        main.indexOf("function prepareVenue"));

    check("F4b the player's seat gets their username from their profile, only for the " +
        "player who asked, without holding the game up",
        /practice\.start\(level, \{ playerName: known \}\)/.test(startBody) &&
        /ProfileClient\.getMyProfile\(\)\.then\(/.test(startBody) &&
        /AuthClient\.userId === userId/.test(startBody) &&
        /practice\.setPlayerName\(name\)/.test(startBody) &&
        !/await ProfileClient/.test(startBody));

    const theme = read("../ui/arenaTheme.js").replace(/\$\{[^}]*\}/g, "TOKEN");
    const rule = (selector) => {
        const at = theme.indexOf(selector + " {");
        return at < 0 ? "" : theme.slice(at, theme.indexOf("}", at));
    };

    check("F5 the practice row is styled, and its buttons are thumb-sized (44px)",
        rule(".p3d-lobby__practice").length > 0 &&
        /min-height:\s*44px/.test(rule(".p3d-lobby .p3d-lobby__practice-level")));

    check("F6 the tick is a chained timer, not setInterval",
        !/setInterval/.test(read("../practice/PracticeMatch.js")) && TICK_MS > 0);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
