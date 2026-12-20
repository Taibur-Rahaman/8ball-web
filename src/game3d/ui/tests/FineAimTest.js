// ============================================================
// FINE AIM (2026-12-08)
// ============================================================
//
// Two buttons that turn the aim a hair at a time. Input only.
//
// Run: node src/game3d/ui/tests/FineAimTest.js

import fs from "node:fs";

import FineAim, {
    FINE_STEP, HOLD_DELAY_MS, HOLD_EVERY_MS, FAST_AFTER, FAST_FACTOR
} from "../FineAim.js";
import { makeDocument } from "./ProgressionUiTestSupport.js";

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

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");
const near = (a, b) => Math.abs(a - b) < 1e-12;

/** Timers the test turns by hand. */
function clock() {
    const queue = [];
    return {
        queue,
        set: (fn, ms) => { queue.push({ fn, ms, live: true }); return queue.length; },
        clear: (id) => { if (queue[id - 1]) { queue[id - 1].live = false; } },
        /** Runs the newest live timer; returns its delay, or null. */
        fire() {
            const t = [...queue].reverse().find((x) => x.live);
            if (!t) { return null; }
            t.live = false;
            t.fn();
            return t.ms;
        }
    };
}

console.log("\nFINE AIM\n");

{
    const turns = [];
    const c = clock();
    const aim = new FineAim({
        onTurn: (t) => turns.push(t), document: makeDocument(),
        setTimeout: c.set, clearTimeout: c.clear
    });

    check("1 a tap is a sixth of a degree", near(FINE_STEP, Math.PI / 180 / 6));

    aim.press(1);
    aim.release();
    check("2 one tap right turns once, clockwise", turns.length === 1 && near(turns[0], FINE_STEP));
    check("3 and nothing more after the finger lifts", c.fire() === null && turns.length === 1);

    aim.press(-1);
    aim.release();
    check("4 one tap left turns once the other way", near(turns[1], -FINE_STEP));

    turns.length = 0;
    aim.press(1);
    const first = c.fire();
    const second = c.fire();
    check("5 holding waits, then repeats quickly",
        first === HOLD_DELAY_MS && second === HOLD_EVERY_MS && turns.length === 3 &&
        HOLD_DELAY_MS >= 250 && HOLD_EVERY_MS <= 80);

    for (let i = 0; i < FAST_AFTER + 2; i += 1) { c.fire(); }
    check("6 a long hold sweeps three times as fast",
        near(turns[turns.length - 1], FINE_STEP * FAST_FACTOR) && near(turns[1], FINE_STEP));

    aim.release();
    const count = turns.length;
    check("7 lifting stops it at once", c.fire() === null && turns.length === count);

    turns.length = 0;
    aim.press(1);
    aim.press(-1);
    c.fire();
    check("8 moving to the other button stops the first: no turning both ways",
        turns.length === 3 && near(turns[0], FINE_STEP) && near(turns[1], -FINE_STEP) && near(turns[2], -FINE_STEP));
    aim.release();

    check("9 two labelled buttons a screen reader can name",
        aim.buttons.left.getAttribute("aria-label") === "Turn the aim a little left" &&
        aim.buttons.right.getAttribute("aria-label") === "Turn the aim a little right");

    // with the real timers, as in a browser (the CueShop lesson)
    let threw = false;
    try {
        const real = new FineAim({ onTurn() {}, document: makeDocument() });
        real.press(1);
        real.release();
        real.dispose();
    } catch { threw = true; }
    check("10 the default timers work when called as the control calls them", !threw);

    let quiet = true;
    try { new FineAim({ document: null }).press(1); new FineAim({ document: makeDocument() }).press(1); } catch { quiet = false; }
    check("11 no document, or nobody listening, is not an error", quiet);
}

{
    const src = read("../FineAim.js");
    const main = read("../../main3d.js");
    const fn = main.slice(main.indexOf("function turnAimOnScreen(turn) {"), main.indexOf("* The cue skin the player chose"));

    check("12 the aim is only turned when a drag on the cloth would be allowed to turn it",
        /g\._humanMayAct\(\)/.test(fn) && /g\.ballInHand && g\.ballInHand\.active/.test(fn) &&
        /!g\.turn\.canAim\(\)/.test(fn) && /g\.net && !g\.net\.isMyTurn/.test(fn));
    check("13 it changes the aim and nothing else: no shot, no power, no message to the server",
        /g\.aim\.setAngle\(/.test(fn) && !/shoot|emit\(|socket|power|strike/i.test(fn.replace(/\/\/.*$/gm, "")));
    check("14 clockwise is measured on the screen, so upright and sideways phones agree",
        /\.project\(pool\.camera\)/.test(fn) && /const clockwise = cross < 0 \? 1 : -1;/.test(fn));
    check("15 the control never imports the game (it stays outside the physics digest's scope)",
        !/from "\.\.\/gameplay\//.test(src) && !/^import /m.test(src));
    check("16 shown on a phone's two layouts only, and hidden with the rest of the HUD",
        /@media \(orientation: portrait\) and \(max-width: 700px\)/.test(src) &&
        /@media \(orientation: landscape\) and \(max-height: 520px\)/.test(src) &&
        /\.p3d-hud--inactive \.p3d-fineaim \{ display: none; \}/.test(src));
    check("17 a failure to build it leaves the game running",
        // RE-BASELINED 2026-12-20 (missing screens): the
        // ball-in-hand overlay mount sits in the same try
        // after FineAim, so the catch is further away;
        // intent unchanged - build failure is caught.
        /new FineAim\(\{[\s\S]{0,1600}\} catch \(error\) \{\s*console\.error\("\[aim\] fine aim failed:"/.test(main));
    check("18 the power bar makes room for it on an upright phone",
        /@media \(orientation: portrait\) and \(max-width: 700px\) \{\s*\.p3d-power \{ height: calc\(100% - 476px\); \}/.test(read("../arenaTheme.js")));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
