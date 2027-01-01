// ============================================================
// STAY AT THE TABLE (2027-01-01)
// ============================================================
//
// The owner: "after win stay minimum 5 seconds at the table."
//
// The result page used to open while the cue ball was still
// standing: nobody saw the shot that won the match. These hold the
// order of things:
//
//   A. TableStay      the shot is played, then the five seconds,
//                     then everything that was held, in order
//   B. the table      says who won meanwhile; the practice card
//                     waits, a match never shows it
//   C. the adapter    hands "game over" to the scene through the
//                     same door, and at once where there is none
//   D. the wiring     main3d, and two things found on the way: a
//                     style's "\25be" that reached the screen as
//                     text, and a notification for every turn
//
// Run: node src/game3d/ui/tests/TableStayTest.js

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import TableStay, { STAY_MS, LONGEST_MS } from "../TableStay.js";
import PoolNetworkAdapter from "../../network/PoolNetworkAdapter.js";

const ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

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

// ============================================================
console.log("\n  -- A. the stay --");
// ============================================================

/** A table, a clock, and somebody who writes down what happens. */
function table(options = {}) {

    const t = { at: 1000, here: true, playing: true, out: [],
        rest: [], ticks: new Map(), id: 0 };

    t.stay = new TableStay({
        atTable: () => t.here,
        playing: () => t.playing,
        onRest: (payload) => t.rest.push([t.at, payload]),
        now: () => t.at,
        every: (fn) => { t.id += 1; t.ticks.set(t.id, fn); return t.id; },
        stop: (id) => t.ticks.delete(id),
        ...options
    });

    t.hear = (payload, name) =>
        t.stay.after(payload, () => t.out.push([t.at, name]));

    t.run = (ms) => {
        for (let gone = 0; gone < ms; gone += 50) {
            t.at += 50;
            for (const fn of [...t.ticks.values()]) fn();
        }
    };

    return t;

}

const first = { matchId: "m1", winnerId: "a" };
const settled = { matchId: "m1", winnerId: "a", settled: true };

{
    check("A1 the owner's five seconds, and a limit above the longest shot",
        STAY_MS >= 5000 && LONGEST_MS >= 30_000 + STAY_MS);

    const t = table();
    t.hear(first, "page 1");
    t.hear(first, "scene 1");
    t.hear(settled, "page 2");
    t.hear(settled, "scene 2");

    t.run(3000);
    check("A2 nothing happens while the last shot is being played",
        t.out.length === 0 && t.rest.length === 0 && t.stay.active);

    t.playing = false;
    t.run(50);
    check("A3 the balls stop: the table is told who won, with the newest word",
        t.rest.length === 1 && t.rest[0][1] === settled && t.out.length === 0);

    const restAt = t.rest[0][0];
    t.run(STAY_MS - 100);
    check("A4 it stays, to the last moment", t.out.length === 0);

    t.run(150);
    check("A5 then everything that was held runs, in the order it came",
        t.out.map((o) => o[1]).join(",") === "page 1,scene 1,page 2,scene 2" &&
        t.out[0][0] - restAt >= STAY_MS, JSON.stringify(t.out));

    check("A6 and nothing is left running", t.ticks.size === 0 && !t.stay.active);

    const before = t.out.length;
    t.hear(settled, "late");
    check("A7 a word that comes after the stay is not held again",
        t.out.length === before + 1);
}

{
    const t = table({ stays: (payload, shot) => shot || payload.winnerId === "me" });
    t.playing = false;

    check("A8 no last shot, and not the winner: at once",
        t.hear({ matchId: "m2", winnerId: "other" }, "x") === true && t.out.length === 1);

    t.hear({ matchId: "m3", winnerId: "me" }, "y");
    t.run(STAY_MS - 100);
    check("A9 no last shot, but the winner: the five seconds all the same",
        t.out.length === 1 && t.rest.length === 1);
    t.run(200);
    check("A10 and then the result", t.out.length === 2);
}

{
    const t = table();
    t.here = false;
    check("A11 not at the table: at once", t.hear(first, "x") === true && t.out.length === 1);

    const u = table();
    u.hear(first, "x");
    u.run(1000);
    u.here = false;
    u.run(50);
    check("A12 a table that is left while it waits gives the result up",
        u.out.length === 1 && !u.stay.active);

    const v = table();
    v.hear(first, "x");
    v.run(LONGEST_MS + 50);
    check("A13 a shot that never ends does not hold the result for ever",
        v.out.length === 1 && v.rest.length === 0);

    const w = table();
    w.hear(first, "x");
    check("A14 finish() hands it on now: a dropped line, a next match",
        w.stay.finish() === true && w.out.length === 1 && w.stay.finish() === false);

    const y = table();
    y.hear(first, "old");
    y.hear({ matchId: "m9", winnerId: "b" }, "new");
    check("A15 the end of another match does not swallow this one",
        y.out.length === 1 && y.out[0][1] === "old" && y.stay.active);
}

{
    const error = console.error;
    console.error = () => {};
    const t = table({ onRest: () => { throw new Error("no words"); } });
    t.stay.after(first, () => { throw new Error("broken"); });
    t.hear(first, "the next one");
    t.playing = false;
    t.run(STAY_MS + 200);
    console.error = error;
    check("A16 a listener that fails does not cost the next one its result",
        t.out.length === 1 && t.out[0][1] === "the next one");
}

// ============================================================
console.log("\n  -- B. what the table says meanwhile --");
// ============================================================

function makeElement() {
    const classes = new Set();
    const el = {
        style: { setProperty() {}, removeProperty() {} }, dataset: {},
        children: [], listeners: {}, attributes: {},
        textContent: "", type: "", offsetWidth: 0,
        classList: {
            add: (...c) => c.forEach((x) => classes.add(x)),
            remove: (...c) => c.forEach((x) => classes.delete(x)),
            contains: (c) => classes.has(c),
            toggle: (c, on) => {
                const want = on === undefined ? !classes.has(c) : Boolean(on);
                if (want) classes.add(c); else classes.delete(c);
                return want;
            }
        },
        appendChild(child) { el.children.push(child); return child; },
        append(...c) { el.children.push(...c); },
        prepend(...c) { el.children.unshift(...c); },
        insertBefore(child) { el.children.push(child); return child; },
        replaceChildren(...c) { el.children = [...c]; },
        addEventListener(type, fn) { (el.listeners[type] ||= []).push(fn); },
        removeEventListener() {},
        setAttribute(k, v) { el.attributes[k] = v; },
        removeAttribute(k) { delete el.attributes[k]; },
        getAttribute: (k) => el.attributes[k] ?? null,
        querySelector: () => null,
        querySelectorAll: () => [],
        contains: () => false,
        focus() {},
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

globalThis.document = {
    head: makeElement(), body: makeElement(),
    getElementById: () => null,
    createElement: () => makeElement(),
    createElementNS: () => makeElement(),
    addEventListener() {}, removeEventListener() {}
};

{
    const { default: GameplayHUD } = await import("../GameplayHUD.js");
    const { buildHudModel } = await import("../HudModel.js");
    const { default: GameRules } = await import("../../game/GameRules.js");

    const realNow = Date.now;
    let now = 5_000_000;
    Date.now = () => now;

    const heard = [];
    const hud = new GameplayHUD(makeElement(), { onOver: (o) => heard.push(o.won) });
    const rules = new GameRules();
    rules.players[0].name = "rahim_88";
    rules.players[1].name = "karim_77";

    const draw = (localSeat = 1) => hud.render(buildHudModel(rules, { localSeat }));
    const card = () => hud.overEl.classList.contains("p3d-over--show");
    const words = () => hud.bannerEl.classList.contains("p3d-banner--show")
        ? `${hud.bannerTitle.textContent} / ${hud.bannerDetail.textContent}` : "";
    const won = (seat, foul = null) => {
        rules.gameOver = true;
        rules.winner = seat;
        rules.lastResult = { foul: Boolean(foul), foulReason: foul,
            pocketedBalls: [8], legal: !foul };
    };
    const fresh = () => { rules.gameOver = false; rules.winner = null; rules.lastResult = null; };

    // ---- practice ----
    hud.setPracticeMode({ computerSeat: 2, label: "PRACTICE · EASY" });
    draw();
    won(1);
    draw();
    check("B1 practice won: the table says so, and no card lies over it",
        words() === "YOU WON / 8-BALL POCKETED" && !card(), words());
    check("B2 heard once, as a win", heard.join() === "true");

    now += STAY_MS - 50;
    draw();
    check("B3 still the table, five seconds long", !card() && words() !== "");
    now += 100;
    draw();
    check("B4 then the card, and the words make way", card() && words() === "");
    check("B5 and it is not heard a second time", heard.length === 1);

    fresh();
    draw();
    check("B6 a new game clears it", !card() && words() === "");

    won(2);
    draw();
    check("B7 practice lost reads COMPUTER WINS",
        words() === "COMPUTER WINS / 8-BALL POCKETED" && heard[1] === false, words());
    fresh();
    draw();

    // ---- a match ----
    hud.setPracticeMode(null);
    won(1);                                    // the game before
    hud.setMatchTable(true);
    draw();
    check("B8 a new match says nothing about the game before", words() === "" && !card());
    fresh();
    draw();

    won(2, "SCRATCH");
    draw(2);
    check("B9 a match won by the other one's foul says whose foul it was",
        words() === "YOU WON / Opponent's foul: Scratch", words());
    check("B10 nothing left to leave: the exit sheet stays closed",
        hud.root.classList.contains("p3d-hud--over") &&
        (hud.openExitSheet(), !hud.exitEl.classList.contains("p3d-over--show")));
    now += STAY_MS * 3;
    draw(2);
    check("B11 a match never shows the card: its result has a page", !card() && words() !== "");

    hud.endIsToldElsewhere();
    draw(2);
    check("B12 the words make way for a result that comes up over the table", words() === "");
    fresh();
    draw(2);

    hud.setOverReason("Opponent left the match");
    won(2);
    rules.lastResult = null;
    draw(2);
    check("B13 no shot ended it: the reason is said",
        words() === "YOU WON / Opponent left the match", words());
    fresh();
    draw(2);

    won(2);
    rules.lastResult = null;
    draw(2);
    check("B13b and where nobody knows it, none is made up",
        words() === "YOU WON / Match over", words());
    fresh();
    draw(2);

    won(1);
    draw(2);
    check("B14 the other player's name stays masked", words() === "RAH### WINS / 8-BALL POCKETED", words());
    check("B15 a loss is heard as one", heard[heard.length - 1] === false);
    fresh();
    draw(2);

    won(1);
    draw(null);
    check("B16 somebody who only watches neither won nor lost", heard[heard.length - 1] === null);

    hud.setCelebrationMode("off");
    fresh();
    draw();
    won(1);
    draw();
    check("B17 who won is said with celebrations off too", words() === "YOU WON / 8-BALL POCKETED");

    Date.now = realNow;
}

// ============================================================
console.log("\n  -- C. the scene hears it through the same door --");
// ============================================================

{
    const listeners = new Map();
    const socket = {
        connected: true, emit() {},
        on: (e, fn) => { (listeners.get(e) || listeners.set(e, []).get(e)).push(fn); },
        off: () => {}
    };
    const say = (e, p) => { for (const fn of listeners.get(e) || []) fn(p); };

    const network = { socket };
    const net = new PoolNetworkAdapter(network);
    const heard = [];
    net.onGameOver((p) => heard.push(p));
    net.joinMatch("m1", "me");
    net.pendingShot = { id: 1 };

    say("pool:gameOver", first);
    check("C1 without a stay (tests, the server) it is told at once", heard.length === 1);

    let go = null;
    net.pendingShot = { id: 2 };
    network.afterLastShot = (payload, tell) => { go = [payload, tell]; };
    say("pool:gameOver", settled);
    check("C2 with one, the scene waits; the adapter itself is done at once",
        heard.length === 1 && go[0] === settled && net.pendingShot === null);
    go[1]();
    check("C3 and hears the same message later", heard.length === 2 && heard[1] === settled);
}

// ============================================================
console.log("\n  -- D. the wiring --");
// ============================================================

{
    const main = read("src/game3d/main3d.js");

    check("D1 the page that shows the result waits for the table",
        /network\.socket\.on\("pool:gameOver", \(payload\) => tableStay\.after\(payload, \(\) => \{/
            .test(main));
    check("D2 and so does the scene",
        /network\.afterLastShot = \(payload, go\) => tableStay\.after\(payload, go\);/.test(main));
    check("D3 a dropped line and a next match end the wait",
        /socket\.on\("disconnect", \(\) => \{[\s\S]{0,200}?tableStay\.finish\(\)/.test(main) &&
        /function startNetworkMatch\(\)[\s\S]{0,300}?handOnTheLastEnd\(\);/.test(main) &&
        /function handOnTheLastEnd\(\)[\s\S]{0,300}?tableStay\.finish\(\)/.test(main));
    check("D4 the end is heard at the table, and only once",
        /hud\.onOver = \(\{ won \}\) => \{/.test(main) &&
        (main.match(/endHeardFor !== payload\.matchId/g) || []).length === 2);

    const scene = read("src/game3d/gameplay/GameplayScene.js");
    check("D5 no cue and no guides on a finished table",
        /const aiming = this\.turn\.canAim\(\) && !placing &&\s*!this\.rules\.gameOver;/.test(scene));

    // ---- A SYMBOL IS WRITTEN AS ITSELF ----
    //
    // The build shrinks the sheets that live in JS as raw text, so a
    // CSS escape in one arrives with its backslash doubled: "\25be"
    // stood on the result page where an arrow belonged, and "\2713"
    // in the shop.
    const files = [];
    const walk = (dir) => {
        for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
            if (e.isDirectory()) {
                if (e.name !== "tests") walk(`${dir}/${e.name}`);
            } else if (e.name.endsWith(".js")) {
                files.push(`${dir}/${e.name}`);
            }
        }
    };
    walk("src");
    const broken = files.filter((f) => /content:\s*["']\\\\[0-9a-fA-F]/.test(read(f)));
    check("D6 no style sheet in JS spells a symbol with a backslash",
        files.length > 100 && broken.length === 0, broken.join(", "));

    const result = read("src/game3d/ui/MatchResultView.js");
    check("D7 the result page starts below the top bar",
        /\.p3d-over__card\{padding-top:81px\}/.test(result) &&
        /body\[data-view="result"\] \.p3d-chud\{display:none!important\}/.test(result));

    const server = read("server/server.js");
    check("D8 a turn is announced on the bell only to somebody who is not at the table",
        /function notifyTurnChange[\s\S]{0,400}?isAtTable\(matchId, playerId\)\.then\(\(seated\) => seated\s*\? null\s*: notificationService\.create\(/
            .test(server));

    check("D9 what the loser's page needs is asked for at the table, and once",
        /onRest: \(payload\) => \{[\s\S]{0,300}?askAfterLoss\(payload\.matchId\)/.test(main) &&
        /const read = askAfterLoss\(payload\.matchId\);/.test(main) &&
        (main.match(/ProfileClient\.getHistory\(10\)/g) || []).length === 1);

    const host = read("src/game3d/ui/HostChatSheet.js");
    check("D10 the AI HOST button stays off the table, the pages after it and the sign-in page",
        ["match", "result", "loss_care", "login"].every((view) =>
            host.includes(`[data-view="${view}"]`)) &&
        /this\.pill\.className = "p3d-hostpill";/.test(host) &&
        /this\.panel\.className = "p3d-hostsheet";/.test(host));
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
