// Coins to the prize (2026-12-08): the plan is sane, the shower
// stays out of the way wherever it should not run, and the result
// card starts it only for a paid, settled win.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { playCoinFlow, planCoins, COIN_COUNT, COIN_FLOW_MS } from "../CoinFlow.js";
import MatchResultView from "../MatchResultView.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const view = readFileSync(path.join(here, "../MatchResultView.js"), "utf8");
const flow = readFileSync(path.join(here, "../CoinFlow.js"), "utf8");

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else { failed += 1; console.log("  FAIL", label, detail ? `- ${detail}` : ""); }
}

console.log("A. the plan");
let seed = 7;
const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const plan = planCoins(COIN_COUNT, 390, random);
check("A1 one entry per coin", plan.length === COIN_COUNT);
check("A2 every coin starts on screen", plan.every((c) => c.startX >= 0 && c.startX <= 390));
check("A3 the whole shower fits its time", plan.every((c) => c.delay + c.duration <= COIN_FLOW_MS),
    String(Math.max(...plan.map((c) => c.delay + c.duration))));
check("A5 every coin turns whole turns, so it lands face up", plan.every((c) => Number.isInteger(c.turns) && c.turns >= 2));
check("A4 coins leave one after another", plan[plan.length - 1].delay > plan[0].delay);

console.log("B. where it does not run");
function fakes({ reduce = false, width = 120, animate = true } = {}) {
    const made = [], timers = [];
    const el = () => { const e = { children: [], className: "", style: {}, parentNode: null, setAttribute() {}, appendChild(c) { c.parentNode = e; e.children.push(c); }, removeChild(c) { e.children = e.children.filter((x) => x !== c); c.parentNode = null; }, animate() { e.animated = (e.animated || 0) + 1; return {}; } }; made.push(e); return e; };
    const doc = { head: el(), createElement: el, getElementById: () => null };
    const win = { innerWidth: 390, matchMedia: () => ({ matches: reduce }), setTimeout: (fn, ms) => { timers.push([fn, ms]); } };
    const host = el();
    const target = el();
    target.getBoundingClientRect = () => ({ left: 200, top: 300, right: 200 + width, width, height: width ? 60 : 0 });
    if (!animate) { delete target.animate; target.animate = undefined; }
    return { doc, win, host, target, timers };
}
{
    const f = fakes({ reduce: true });
    check("B1 nothing on a device that asks for reduced motion",
        playCoinFlow(f).coins === 0 && f.host.children.length === 0);
}
{
    const f = fakes({ width: 0 });
    check("B2 nothing when the prize is not on screen",
        playCoinFlow(f).coins === 0 && f.host.children.length === 0);
}
{
    const f = fakes({ animate: false });
    check("B3 nothing without element.animate", playCoinFlow(f).coins === 0);
}
check("B4 nothing without a document or target",
    playCoinFlow({}).coins === 0 && playCoinFlow({ doc: {}, win: {}, host: {} }).coins === 0);

console.log("C. when it runs");
{
    const f = fakes();
    const run = playCoinFlow({ ...f, random });
    const layer = f.host.children[0];
    check("C1 it launches every coin", run.coins === COIN_COUNT && layer && layer.children.length === COIN_COUNT);
    check("C2 each coin is animated", layer.children.every((c) => c.animated === 1));
    const spins = layer.children.map((c) => c.children[0]);
    check("C2b each coin holds a disc that tumbles", spins.every((sp) => sp.className === "p3d-coinflow__spin" && sp.animated === 1));
    check("C2c the disc has an edge five layers thick and two faces",
        spins.every((sp) => sp.children.filter((k) => k.className === "p3d-coinflow__edge").length === 5 &&
            sp.children.filter((k) => /p3d-coinflow__face /.test(k.className)).length === 2));
    check("C2d built in 3D", /transform-style: preserve-3d/.test(flow) && /backface-visibility: hidden/.test(flow) && /perspective: 420px/.test(flow));
    check("C3 the prize glows", f.target.animated === 1);
    check("C4 the layer cannot be touched", /pointer-events: none/.test(flow) && layer.className === "p3d-coinflow");
    check("C5 a clean-up is scheduled", f.timers.length === 1 && f.timers[0][1] <= COIN_FLOW_MS + 600);
    f.timers[0][0]();
    check("C6 and it removes the layer", f.host.children.length === 0);
    run.cancel();
    check("C7 cancelling twice is harmless", f.host.children.length === 0);
}

console.log("D. only for a paid, settled win");
check("D1 the card starts coins only for the winner of a payout above zero",
    /stage >= 1 && !this\._sequenceCoinsStarted &&\s*this\.won && this\.balanceEl &&[\s\S]*?this\.payload\.winnerPayout > 0\) \{\s*this\._sequenceCoinsStarted = true;\s*this\._startCoins\(this\.balanceEl\);/.test(view));
check("D2 from one place only", (view.match(/_startCoins\(/g) || []).length === 2);
const pending = view.slice(view.indexOf("_renderPending() {"), view.indexOf("    _render() {"));
check("D3 never from the unsettled card", !/_startCoins|playCoinFlow/.test(pending));
check("D4 a new card stops an old shower", /_clearBody\(\) \{[\s\S]{0,3000}this\._stopCoins\(\);/.test(view));
check("D5 the shower writes no amount", !/textContent|formatUsdt|winnerPayout|innerHTML/.test(flow.replace(/\/\/.*$/gm, "").replace(/style\.textContent = CSS;/, "")));
check("D6 no interval", !/setInterval/.test(flow));

// The card's own guard once looked for another figure than the one the
// coins were sent to, and for two weeks nothing fell and nothing was
// heard. So the guard is run here, not read.
{
    const run = (figures) => {
        const f = fakes();
        let heard = 0;
        const had = globalThis.window;
        globalThis.window = { ...f.win, requestAnimationFrame: (fn) => fn() };
        try {
            MatchResultView.prototype._startCoins.call({
                doc: f.doc, element: f.host, _stopCoins() {},
                onCoins: (n) => { heard = n; }, ...figures(f.target)
            }, f.target);
        } finally {
            if (had === undefined) { delete globalThis.window; } else { globalThis.window = had; }
        }
        return [heard, f.host.children.length];
    };
    const line = run((target) => ({ balanceEl: target, prizeEl: null }));
    check("D7 coins sent to the balance line of this card fall, and are heard",
        line[0] === COIN_COUNT && line[1] === 1, JSON.stringify(line));
    const prize = run((target) => ({ balanceEl: null, prizeEl: target }));
    check("D8 and to the prize cell", prize[0] === COIN_COUNT && prize[1] === 1, JSON.stringify(prize));
    const old = run(() => ({ balanceEl: {}, prizeEl: null }));
    check("D9 none for a card that has been replaced", old[0] === 0 && old[1] === 0, JSON.stringify(old));
}

console.log("E. the sound");
{
    const { default: SoundEngine } = await import("../../audio/SoundEngine.js");
    const calls = [];
    const fake = { muted: false, ctx: { state: "running", currentTime: 10 }, _starts: [], random: () => 0.5,
        _tone: (t, o) => calls.push(["tone", t, o]), _noiseHit: (t, o) => calls.push(["noise", t, o]) };
    fake._start = SoundEngine.prototype._start.bind(fake);
    const ok = SoundEngine.prototype.coins.call(fake);
    const tones = calls.filter((c) => c[0] === "tone");
    check("E1 sixteen clinks and a closing ring", ok === true && tones.length === 16 * 2 + 3);
    check("E2 nothing sounds before the first coin lands", Math.min(...calls.map((c) => c[1])) >= 10 + 1.0);
    check("E3 it is over with the shower", Math.max(...calls.map((c) => c[1])) <= 10 + 3.1);
    check("E4 no single tone is loud", tones.every((c) => c[2].gain <= 0.3));
    calls.length = 0;
    fake.muted = true;
    check("E5 silent when muted", SoundEngine.prototype.coins.call(fake) === false && calls.length === 0);
    fake.muted = false; fake.ctx.state = "suspended";
    check("E6 silent before the first tap unlocks sound", SoundEngine.prototype.coins.call(fake) === false);
    // the recording
    const { COINS_URL, COINS_LEAD } = await import("../../audio/SoundEngine.js");
    const started = [];
    const rec = { muted: false, random: () => 0.5, _starts: [], master: {}, coinBuffer: { duration: 2.45 },
        ctx: { state: "running", currentTime: 10,
            createBufferSource: () => ({ connect() {}, start(at) { started.push(at); } }),
            createGain: () => ({ gain: {}, connect() {} }) },
        _tone: () => started.push("tone"), _noiseHit: () => started.push("noise") };
    rec._start = SoundEngine.prototype._start.bind(rec);
    check("E9 with the recording loaded, it plays that and no tones",
        SoundEngine.prototype.coins.call(rec) === true && started.length === 1 && typeof started[0] === "number");
    check("E10 timed to the first coins landing", Math.abs(started[0] - (10 + 0.005 + COINS_LEAD)) < 1e-9 && COINS_LEAD + 2.45 <= 3.4);
    rec.muted = true; started.length = 0;
    check("E11 the recording is silent when muted too", SoundEngine.prototype.coins.call(rec) === false && started.length === 0);
    {
        const eng = new SoundEngine({ AudioContextImpl: null, storage: null, coinsUrl: COINS_URL, fetch: () => { throw new Error("offline"); } });
        eng.ctx = { decodeAudioData() {} };
        const a = await eng.loadCoins(); const b = await eng.loadCoins(); const c = await eng.loadCoins();
        check("E12 a recording that will not come is asked for twice at most, and the tones carry on",
            a === false && b === false && c === false && eng._coinsAttempts === 2 && eng.coinBuffer === null);
        let asked = null;
        const ok = new SoundEngine({ AudioContextImpl: null, storage: null, coinsUrl: COINS_URL,
            fetch: (u) => { asked = u; return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) }; } });
        ok.ctx = { decodeAudioData: (bytes, yes) => yes({ duration: 2.45 }) };
        check("E13 it loads from /sounds/coins-v2.mp3", (await ok.loadCoins()) === true && asked === "/sounds/coins-v2.mp3" && ok.coinBuffer.duration === 2.45);
    }
    const { existsSync, statSync } = await import("node:fs");
    const file = path.join(here, "../../../../public/sounds/coins-v2.mp3");
    check("E14 the file ships, and is small", existsSync(file) && statSync(file).size > 10000 && statSync(file).size < 60000);
    check("E15 its source is written down", /coins-v2\.mp3/.test(readFileSync(path.join(here, "../../../../public/sounds/CREDITS.txt"), "utf8")));
    const main = readFileSync(path.join(here, "../../main3d.js"), "utf8");
    check("E16 the app gives the engine the recording", /coinsUrl: COINS_URL/.test(main));
    check("E7 the app plays it through the game's sound engine", /onCoins: \(\) => \{\s*if \(gameSound\) \{\s*gameSound\.coins\(\);/.test(main));
    check("E8 the card asks for it only when coins are on screen", /this\._coins\.coins > 0 &&\s*typeof this\.onCoins === "function"/.test(view));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
