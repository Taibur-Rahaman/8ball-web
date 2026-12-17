// ============================================================
// SOUND EFFECTS (2026-12-07)
// ============================================================
//
// SoundEngine (synthesised sounds), ImpactListener (hears the
// table) and SoundToggle (the mute button), against a fake Web
// Audio context and fake balls.
//
// Run: node src/game3d/ui/tests/SoundEffectsTest.js

import { readFileSync } from "node:fs";

import SoundEngine, {
    loudness,
    ROLL_AWAY_SECONDS,
    TABLE_SPRITE_CLIPS,
    TABLE_SPRITE_LOOPS,
    TABLE_SPRITE_URL
} from "../../audio/SoundEngine.js";
import ImpactListener, { IMPACT_THRESHOLD } from "../../audio/ImpactListener.js";
import SoundToggle from "../SoundToggle.js";
import Haptics, { PATTERNS } from "../../audio/Haptics.js";
import { tapTarget, installTapFeedback } from "../../audio/tapFeedback.js";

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

function section(t) {
    console.log(`\n  -- ${t} --`);
}

// ---- a fake Web Audio ----
function fakeAudio() {
    const made = { oscillators: 0, sources: 0, filters: 0, gains: 0, contexts: 0 };
    const param = () => ({
        value: 0,
        setValueAtTime() {}, linearRampToValueAtTime() {},
        exponentialRampToValueAtTime() {}, setTargetAtTime(v) { this.value = v; },
        cancelScheduledValues() {}
    });
    const node = (extra = {}) => ({ connect() {}, ...extra });
    class FakeContext {
        constructor() {
            made.contexts += 1;
            this.state = "running";
            this.currentTime = 1;
            this.sampleRate = 8000;
            this.destination = node();
        }
        resume() { this.state = "running"; return Promise.resolve(); }
        createGain() { made.gains += 1; return node({ gain: param() }); }
        createDynamicsCompressor() {
            return node({ threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() });
        }
        createOscillator() {
            made.oscillators += 1;
            return node({ type: "sine", frequency: param(), start() {}, stop() {} });
        }
        createBiquadFilter() { made.filters += 1; return node({ type: "", frequency: param(), Q: param() }); }
        createBufferSource() { made.sources += 1; return node({ buffer: null, start() {} }); }
        createBuffer(ch, len) {
            const data = new Float32Array(len);
            return { getChannelData: () => data };
        }
    }
    return { FakeContext, made };
}

const memoryStorage = () => {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m };
};

console.log("\nSOUND EFFECTS\n");

section("A. the engine");

{
    const { FakeContext, made } = fakeAudio();
    const storage = memoryStorage();
    const sound = new SoundEngine({ AudioContextImpl: FakeContext, storage });

    check("A1 silent before the first tap: nothing plays, no context exists",
        sound.strike(1) === false && sound.clack(20) === false && made.contexts === 0);

    check("A2 the first tap unlocks it", sound.unlock() === true && made.contexts === 1);

    check("A3 every sound plays once unlocked",
        sound.strike(0.8) && sound.clack(12) && sound.cushion(9) &&
        sound.pocket(7) && sound.chime(true) && made.oscillators > 0 && made.sources > 0);

    sound.setMuted(true);
    check("A4 muted: nothing plays, and it is remembered on this device",
        sound.clack(20) === false && storage.getItem("arena.sound") === "off");

    const again = new SoundEngine({ AudioContextImpl: FakeContext, storage });
    check("A5 a new visit starts muted too", again.muted === true);

    sound.toggle();
    check("A6 toggle turns it back on", sound.muted === false && storage.getItem("arena.sound") === "on");

    let plays = 0;
    for (let k = 0; k < 40; k += 1) {
        if (sound.clack(30)) { plays += 1; }
    }
    check("A7 a burst is capped (a break must not be a wall of noise)", plays <= 10, String(plays));

    check("A8 loudness follows speed, from a quiet floor to full",
        loudness(0) === 0 && loudness(0.2) === 0.05 && loudness(26) === 1 && loudness(80) === 1 &&
        loudness(5) < loudness(10) && loudness(10) < loudness(20));

    const none = new SoundEngine({ AudioContextImpl: null, storage: null });
    check("A9 no Web Audio at all: no error, no sound",
        none.unlock() === false && none.strike(1) === false && none.toggle() === true);
}

section("B. hearing the table");

const R = 0.1366;

function ball(number, x, z, vx = 0, vz = 0) {
    return {
        number, body: {},
        p: { x, z }, v: { x: vx, z: vz },
        getPosition() { return { x: this.p.x, z: this.p.z }; },
        getVelocity() { return { x: this.v.x, z: this.v.z }; }
    };
}

function recorder() {
    const heard = [];
    return {
        heard,
        strike: (p) => heard.push(["strike", p]),
        clack: (s) => heard.push(["clack", s]),
        cushion: (s) => heard.push(["cushion", s]),
        pocket: (s) => heard.push(["pocket", s])
    };
}

{
    const sound = recorder();
    const cue = ball(0, 0, 3);
    const one = ball(1, 0, 0);
    const scene = { rack: { balls: [cue, one] }, pockets: { pocketed: new Set() } };
    const listener = new ImpactListener({ sound, ballRadius: R, halfWidth: 2.4, halfLength: 4.8 });

    listener.update(scene);
    check("B1 the first frame only learns the table", sound.heard.length === 0);

    cue.v = { x: 0, z: -18 };
    listener.update(scene);
    check("B2 the cue ball leaving rest with nothing near: the strike",
        sound.heard.length === 1 && sound.heard[0][0] === "strike" &&
        sound.heard[0][1] > 0.4 && sound.heard[0][1] <= 1, JSON.stringify(sound.heard));

    cue.p = { x: 0, z: 2 * R + 0.005 };
    cue.v = { x: 0, z: -2 };
    one.v = { x: 0, z: -15 };
    listener.update(scene);
    check("B3 two touching balls jolted together: ONE clack, as loud as the bigger jolt",
        sound.heard.length === 2 && sound.heard[1][0] === "clack" &&
        Math.abs(sound.heard[1][1] - 16) < 0.01, JSON.stringify(sound.heard[1]));

    one.p = { x: 0, z: -4.8 + R + 0.01 };
    one.v = { x: 0, z: 12 };
    cue.v = { x: 0, z: -1.95 };
    listener.update(scene);
    check("B4 a ball jolted at a rail: the cushion",
        sound.heard.length === 3 && sound.heard[2][0] === "cushion");

    cue.v = { x: 0, z: -1.85 };
    one.v = { x: 0, z: 11.9 };
    listener.update(scene);
    check(`B5 rolling friction (well under ${IMPACT_THRESHOLD} per frame) is silent`,
        sound.heard.length === 3);

    scene.pockets.pocketed.add(one);
    one.body = null;
    listener.update(scene);
    listener.update(scene);
    check("B6 a pot: one pocket sound, once", sound.heard.filter((h) => h[0] === "pocket").length === 1);

    scene.pockets.pocketed.delete(one);
    one.body = {};
    listener.update(scene);
    scene.pockets.pocketed.add(one);
    listener.update(scene);
    check("B7 after a re-rack the same ball can drop again",
        sound.heard.filter((h) => h[0] === "pocket").length === 2);
}

{
    const sound = recorder();
    const balls = Array.from({ length: 15 }, (_, k) => ball(k + 1, (k % 5) * 0.3 - 0.6, Math.floor(k / 5) * 0.3));
    const scene = { rack: { balls }, pockets: { pocketed: new Set() } };
    const listener = new ImpactListener({ sound, ballRadius: R, halfWidth: 2.4, halfLength: 4.8 });
    listener.update(scene);
    balls.forEach((b, k) => { b.v = { x: (k % 3) - 1, z: 20 }; });
    listener.update(scene);
    check("B8 at most five sounds in one frame", sound.heard.length <= 5, String(sound.heard.length));

    const frozen = new Proxy(ball(0, 0, 0), {
        set() { throw new Error("the listener wrote to a ball"); }
    });
    const quiet = new ImpactListener({ sound: recorder(), ballRadius: R });
    let threw = false;
    try {
        quiet.update({ rack: { balls: [frozen] }, pockets: { pocketed: new Set() } });
        quiet.update({ rack: { balls: [frozen] }, pockets: { pocketed: new Set() } });
    } catch {
        threw = true;
    }
    check("B9 the listener never writes to a ball", !threw);
}

section("B2. haptics");

{
    const buzzes = [];
    let clock = 1000;
    const nav = { vibrate: (p) => { buzzes.push(p); return true; } };
    const storage = memoryStorage();
    const haptics = new Haptics({ navigator: nav, storage, now: () => clock });

    check("B2.1 a pot buzzes once", haptics.pocket(false) === true && buzzes[0] === PATTERNS.pocket);

    clock += 20;
    check("B2.2 two pots in the same instant are one buzz", haptics.pocket(false) === false && buzzes.length === 1);

    clock += 200;
    haptics.pocket(true);
    check("B2.3 the cue ball down: a double buzz", JSON.stringify(buzzes[1]) === JSON.stringify(PATTERNS.scratch));

    clock += 200;
    haptics.strike(1);
    clock += 200;
    haptics.strike(0);
    check("B2.4 the strike is a faint tap that grows with power",
        buzzes[2] === PATTERNS.strikeMax && buzzes[3] === PATTERNS.strikeMin && buzzes[2] <= 20);

    haptics.setEnabled(false);
    clock += 200;
    check("B2.5 switched off: no buzz, remembered",
        haptics.pocket() === false && buzzes.length === 4 && storage.getItem("arena.haptics") === "off" &&
        new Haptics({ navigator: nav, storage }).enabled === false);

    const iphone = new Haptics({ navigator: {}, storage: null });
    check("B2.6 a phone without vibration (iPhone): nothing, no error",
        iphone.supported === false && iphone.pocket() === false);

    // The listener buzzes on pots and strikes, never on clacks.
    const felt = [];
    const listener = new ImpactListener({
        sound: recorder(),
        haptics: { pocket: (s) => felt.push(["pocket", s]), strike: (p) => felt.push(["strike", p]) },
        ballRadius: R, halfWidth: 2.4, halfLength: 4.8
    });
    const cue = ball(0, 0, 3);
    const one = ball(1, 0, 0);
    const scene = { rack: { balls: [cue, one] }, pockets: { pocketed: new Set() } };
    listener.update(scene);
    cue.v = { x: 0, z: -20 };
    listener.update(scene);
    cue.p = { x: 0, z: 2 * R };
    cue.v = { x: 0, z: -3 };
    one.v = { x: 0, z: -16 };
    listener.update(scene);
    scene.pockets.pocketed.add(one); one.body = null;
    listener.update(scene);
    scene.pockets.pocketed.add(cue); cue.body = null;
    listener.update(scene);
    check("B2.7 the table buzzes on the strike and each pot (double for the cue ball), not on clacks",
        JSON.stringify(felt.map((f) => f[0])) === JSON.stringify(["strike", "pocket", "pocket"]) &&
        felt[1][1] === false && felt[2][1] === true, JSON.stringify(felt));
}

section("B3. button taps");

{
    const { FakeContext } = fakeAudio();
    const sound = new SoundEngine({ AudioContextImpl: FakeContext, storage: memoryStorage() });
    sound.unlock();
    check("B3.1 a tap has its own soft click", sound.tap() === true);
    sound.setMuted(true);
    check("B3.2 and is silent when muted", sound.tap() === false);

    // Elements that know closest(), like the DOM's.
    const el = (tag, cls = "", attrs = {}, parent = null) => ({
        tagName: tag.toUpperCase(), className: cls, attrs, parent, disabled: Boolean(attrs.disabled),
        getAttribute(n) { return n in this.attrs ? String(this.attrs[n]) : null; },
        matches(sel) {
            return sel.split(",").map((x) => x.trim()).some((x) =>
                x === this.tagName.toLowerCase() ||
                (x.startsWith(".") && this.className.split(/\s+/).includes(x.slice(1))) ||
                (x === "[role=\"button\"]" && this.attrs.role === "button") ||
                (x === "a[href]" && this.tagName === "A" && "href" in this.attrs) ||
                (x === "[data-tap]" && "data-tap" in this.attrs));
        },
        closest(sel) { let n = this; while (n) { if (n.matches(sel)) { return n; } n = n.parent; } return null; }
    });

    const button = el("button", "p3d-btn");
    const label = el("span", "label", {}, button);
    const nav = el("div", "p3d-lobby__nav-item p3d-lobby__nav-item--on");
    const current = el("div", "p3d-lobby__nav-item p3d-lobby__nav-item--current");
    const off = el("button", "p3d-btn", { disabled: true });
    const aria = el("div", "x", { role: "button", "aria-disabled": "true" });
    const canvas = el("canvas", "");

    check("B3.3 a button, a click on its label, and a lobby nav entry all count",
        tapTarget(button) === button && tapTarget(label) === button && tapTarget(nav) === nav);
    check("B3.4 the current section, disabled controls and the game canvas do not",
        tapTarget(current) === null && tapTarget(off) === null &&
        tapTarget(aria) === null && tapTarget(canvas) === null);

    const heard = [];
    let listener = null;
    const doc = {
        addEventListener: (type, fn, capture) => { if (type === "click" && capture === true) { listener = fn; } },
        removeEventListener: () => { listener = null; }
    };
    const stop = installTapFeedback(doc, {
        sound: { tap: () => heard.push("sound") },
        haptics: { tap: () => heard.push("buzz") }
    });
    listener({ target: label });
    listener({ target: canvas });
    check("B3.5 one listener, in the capture phase: a click on a button clicks and ticks, the table stays quiet",
        JSON.stringify(heard) === JSON.stringify(["sound", "buzz"]));
    stop();
    check("B3.6 and it can be removed", listener === null);
}

section("C. the mute button");

{
    const { FakeContext } = fakeAudio();
    const sound = new SoundEngine({ AudioContextImpl: FakeContext, storage: memoryStorage() });
    const doc = makeDocument();

    // The button sets aria attributes. Elements from an older
    // makeDocument() have no attribute methods, so they are added
    // here when missing and this suite does not depend on which
    // version of the shared support it runs against.
    const plainElement = doc.createElement.bind(doc);
    doc.createElement = (tag) => {
        const node = plainElement(tag);
        if (typeof node.setAttribute !== "function") {
            const attrs = new Map();
            node.setAttribute = (name, value) => { attrs.set(String(name), String(value)); };
            node.getAttribute = (name) => (attrs.has(String(name)) ? attrs.get(String(name)) : null);
            node.hasAttribute = (name) => attrs.has(String(name));
            node.removeAttribute = (name) => { attrs.delete(String(name)); };
        }
        return node;
    };
    doc.createElementNS = (ns, tag) => doc.createElement(tag);
    const toggle = new SoundToggle({ sound, document: doc });

    check("C1 starts showing sound on",
        !String(toggle.element.className).includes("--off") &&
        toggle.element.getAttribute("aria-pressed") === "true");

    toggle.element.click();
    check("C2 a tap mutes, and the button says so",
        sound.muted === true && String(toggle.element.className).includes("p3d-sound--off") &&
        /turn on/.test(toggle.element.getAttribute("aria-label")));

    toggle.element.click();
    check("C3 a second tap turns it back on", sound.muted === false);

    const src = readFileSync(new URL("../SoundToggle.js", import.meta.url), "utf8");
    check("C4 no innerHTML", !/innerHTML/.test(src));
}

section("D. wiring");

{
    const scene = readFileSync(new URL("../../gameplay/GameplayScene.js", import.meta.url), "utf8");
    const step = scene.slice(scene.indexOf("    step(delta) {"));
    const physicsAt = step.indexOf("this.physicsWorld.step(");
    const listenAt = step.indexOf("this.impacts.update(this)");

    check("D1 the table is heard after the physics step, never before",
        physicsAt > 0 && listenAt > physicsAt);

    check("D2 GameplayScene imports no audio code - the server's headless run never loads it",
        !/audio\//.test(scene.split("\n").filter((l) => l.startsWith("import")).join("\n")));

    // Since 2026-12-07 (later) one audio file is fetched: the sprite
    // of public-domain table recordings. Nothing else, and never an
    // <audio> element. v2 adds the rack's rolling loop.
    const engine = readFileSync(new URL("../../audio/SoundEngine.js", import.meta.url), "utf8");
    // Two since 2026-12-08: the coin recording for the result card
    // is its own small file, so the sprite's offsets stay untouched.
    check("D3 the engine fetches two files, the table sprite and the coins, and never builds an <audio>",
        !/new Audio\(/.test(engine) &&
        (engine.match(/"\/sounds\/[a-z0-9-]+\.mp3"/g) || []).length === 2 &&
        /export const COINS_URL = "\/sounds\/coins-v1\.mp3";/.test(engine) &&
        TABLE_SPRITE_URL === "/sounds/table-sounds-v2.mp3");

    const main = readFileSync(new URL("../../main3d.js", import.meta.url), "utf8");
    check("D4 the game hands the engine that sprite",
        /new SoundEngine\(\{\s*spriteUrl:\s*TABLE_SPRITE_URL,\s*coinsUrl:\s*COINS_URL\s*\}\)/.test(main));
}

section("E. recorded, wooden table sounds (2026-12-07)");

// A fake Web Audio that can decode, and a sprite whose takes start
// where TABLE_SPRITE_CLIPS says - optionally late by `lateBy`, as an
// MP3 decoder that keeps its priming samples would leave them.
function decodingAudio({ lateBy = 0, failDecode = false } = {}) {
    const base = fakeAudio();
    const played = [];
    const RATE = 8000;
    const total = Math.ceil(11.3 * RATE);
    const data = new Float32Array(total);
    for (const takes of Object.values(TABLE_SPRITE_CLIPS)) {
        for (const [start] of takes) {
            const at = Math.round((start + 0.003 + lateBy) * RATE);
            for (let k = 0; k < 40; k += 1) { data[at + k] = 0.6 * Math.cos(k); }
        }
    }
    class Ctx extends base.FakeContext {
        decodeAudioData(bytes, ok, fail) {
            if (failDecode) { const e = new Error("bad"); if (fail) fail(e); return Promise.reject(e); }
            const buffer = { sampleRate: RATE, length: total, getChannelData: () => data };
            if (ok) ok(buffer);
            return Promise.resolve(buffer);
        }
        createBufferSource() {
            base.made.sources += 1;
            const src = { buffer: null, loop: false, loopStart: 0, loopEnd: 0,
                playbackRate: { value: 1, setValueAtTime(v) { this.value = v; }, linearRampToValueAtTime() {} },
                connect() {},
                start(t, offset, duration) {
                    this.record = { t, offset, duration, rate: this.playbackRate.value, sprite: Boolean(this.buffer && this.buffer.sampleRate),
                        loop: this.loop, loopStart: this.loopStart, loopEnd: this.loopEnd, stoppedAt: null };
                    played.push(this.record);
                },
                stop(t) { if (this.record) { this.record.stoppedAt = t; } } };
            return src;
        }
    }
    return { Ctx, made: base.made, played };
}

const fetchCounter = (ok = true) => {
    const calls = [];
    const f = (url) => { calls.push(url); return Promise.resolve(ok ? { ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) } : { ok: false }); };
    return { f, calls };
};

const near = (a, b) => Math.abs(a - b) < 1e-6;

{
    const { Ctx, made, played } = decodingAudio();
    const net = fetchCounter();
    let r = 0;
    const seq = [0.1, 0.1, 0.1, 0.6, 0.6, 0.6, 0.9, 0.2, 0.2, 0.2];
    const sound = new SoundEngine({ AudioContextImpl: Ctx, storage: memoryStorage(), spriteUrl: TABLE_SPRITE_URL, fetch: net.f, random: () => seq[(r++) % seq.length] });

    check("E1 nothing is downloaded before the first tap", net.calls.length === 0);

    sound.unlock();
    sound.unlock();

    check("E2 the first tap fetches the sprite, once", net.calls.length === 1 && net.calls[0] === TABLE_SPRITE_URL);

    // Before it has decoded, the synthesised sounds play.
    const oscBefore = made.oscillators;
    sound.clack(20);
    check("E3 until the takes are ready, the synthesised clack plays",
        made.oscillators > oscBefore && played.filter((x) => x.sprite).length === 0);

    await sound.loadSprite();
    await new Promise((done) => setTimeout(done, 0));

    check("E4 once decoded, the takes are ready", Boolean(sound.sprite) && near(sound.sprite.shift, 0), JSON.stringify(sound.sprite && sound.sprite.shift));

    const oscReady = made.oscillators;
    sound.clack(20);
    const hard = played[played.length - 1];
    check("E5 a hard hit plays a recorded clack take, no oscillator",
        made.oscillators === oscReady && hard && hard.sprite &&
        TABLE_SPRITE_CLIPS.clack.some(([s0, d0]) => near(hard.offset, s0) && near(hard.duration, d0)),
        JSON.stringify(hard));

    sound.clack(1);
    const soft = played[played.length - 1];
    check("E6 a soft touch plays a soft (kiss) take, not a quiet hard one",
        TABLE_SPRITE_CLIPS.kiss.some(([s0]) => near(soft.offset, s0)), JSON.stringify(soft));

    // The fake clock never moves on its own; move it so the voice
    // cap (10 starts in 60 ms) does not refuse the checks below.
    const later = () => { sound.ctx.currentTime += 1; };

    const takes = [];
    for (let k = 0; k < 6; k += 1) { later(); sound.strike(0.7); takes.push(played[played.length - 1].offset); }
    check("E7 the same take never plays twice running",
        takes.every((o, i) => i === 0 || o !== takes[i - 1]), JSON.stringify(takes));

    const takesPlayed = played.filter((x) => x.sprite);
    check("E8 each take is played a little faster or slower (within 8%)",
        takesPlayed.every((x) => x.rate > 0.92 && x.rate < 1.08) &&
        new Set(takesPlayed.map((x) => x.rate)).size > 1);

    later(); sound.cushion(10); const c = played[played.length - 1];
    later(); sound.pocket(8); const p = played[played.length - 1];
    later(); sound.tap(); const t = played[played.length - 1];
    check("E9 cushion, pocket and the button tick play their own takes",
        TABLE_SPRITE_CLIPS.cushion.some(([s0]) => near(c.offset, s0)) &&
        TABLE_SPRITE_CLIPS.pocket.some(([s0]) => near(p.offset, s0)) &&
        TABLE_SPRITE_CLIPS.tap.some(([s0]) => near(t.offset, s0)));

    later();
    const before = played.length;
    sound.setMuted(true);
    sound.clack(20); sound.strike(1); sound.pocket(9);
    check("E10 muted: no take plays", played.length === before);
    sound.setMuted(false);

    later();
    const oscChime = made.oscillators;
    sound.chime(true);
    check("E11 the end chime is a synthesised marimba (two partials a note)",
        made.oscillators - oscChime === 8);

    later();
    let capped = 0;
    for (let k = 0; k < 40; k += 1) { if (sound.clack(26)) { capped += 1; } }
    check("E12 a break is still capped with recorded takes", capped <= 10, String(capped));
}

{
    // A decoder that kept the MP3's priming samples: every take 24 ms late.
    const { Ctx, played } = decodingAudio({ lateBy: 0.024 });
    const sound = new SoundEngine({ AudioContextImpl: Ctx, storage: memoryStorage(), spriteUrl: TABLE_SPRITE_URL, fetch: fetchCounter().f });
    sound.unlock();
    await sound.loadSprite();
    sound.clack(20);
    const last = played[played.length - 1];
    check("E13 a decoder's shift is found and every take moves with it",
        Math.abs(sound.sprite.shift - 0.024) < 0.0005 &&
        TABLE_SPRITE_CLIPS.clack.some(([s0]) => Math.abs(last.offset - (s0 + sound.sprite.shift)) < 1e-9),
        JSON.stringify({ shift: sound.sprite.shift, last }));
}

{
    // The file will not come: synthesis carries on, and it is asked
    // for twice at most however often the player taps.
    const { Ctx, made } = decodingAudio();
    const net = fetchCounter(false);
    const sound = new SoundEngine({ AudioContextImpl: Ctx, storage: memoryStorage(), spriteUrl: TABLE_SPRITE_URL, fetch: net.f });
    sound.unlock();
    const ok1 = await sound.loadSprite();
    for (let k = 0; k < 5; k += 1) { sound.unlock(); await sound.loadSprite(); }
    const osc = made.oscillators;
    check("E14 a missing file: no error, the synthesised sounds still play",
        ok1 === false && sound.sprite === null && sound.clack(20) === true && made.oscillators > osc);
    check("E15 and it is requested twice at most", net.calls.length === 2, String(net.calls.length));

    const bad = decodingAudio({ failDecode: true });
    const s2 = new SoundEngine({ AudioContextImpl: bad.Ctx, storage: memoryStorage(), spriteUrl: TABLE_SPRITE_URL, fetch: fetchCounter().f });
    s2.unlock();
    check("E16 an undecodable file is the same: synthesis", (await s2.loadSprite()) === false && s2.strike(1) === true);
}

{
    // The shipped file and its credits.
    const root = new URL("../../../../", import.meta.url);
    const mp3 = readFileSync(new URL("public/sounds/table-sounds-v2.mp3", root));
    const credits = readFileSync(new URL("public/sounds/CREDITS.txt", root), "utf8");
    const header = mp3.subarray(0, 3).toString("latin1");
    check("E17 the sprite ships as an MP3 under 200 KB",
        (header === "ID3" || (mp3[0] === 0xff && (mp3[1] & 0xe0) === 0xe0)) && mp3.length < 200 * 1024,
        `${header} ${mp3.length}`);
    const ends = Object.values(TABLE_SPRITE_CLIPS).flat().map(([s0, d0]) => s0 + d0);
    const [loopStart, loopLength] = TABLE_SPRITE_LOOPS.roll;
    check("E18 every take ends before the rolling loop, and the loop inside the 11.24 s sprite",
        Math.max(...ends) <= loopStart && loopStart + loopLength <= 11.24);
    check("E19 the credits name every source recording, all CC0",
        ["675330", "245397", "332472", "379327", "42364", "441857", "443057", "882366", "655042"]
            .every((id) => credits.includes(`freesound.org/s/${id}/`)) &&
        /CC0 1\.0/.test(credits) && /table-sounds-v2\.mp3/.test(credits));
    const engine = readFileSync(new URL("../../audio/SoundEngine.js", import.meta.url), "utf8");
    const align = engine.slice(engine.indexOf("_alignSprite(buffer) {"), engine.indexOf("_loop(kind"));
    check("E20 the loop is not a take: the search for each take's hit never looks in it",
        !Object.keys(TABLE_SPRITE_CLIPS).includes("roll") &&
        /Object\.values\(TABLE_SPRITE_CLIPS\)/.test(align) && !/TABLE_SPRITE_LOOPS/.test(align));
}

section("F. a real ball rolling, in the rack and under the table (2026-12-07)");

{
    const { Ctx, made, played } = decodingAudio();
    const seq = [0.5, 0.25, 0.75];
    let r = 0;
    const sound = new SoundEngine({ AudioContextImpl: Ctx, storage: memoryStorage(), spriteUrl: TABLE_SPRITE_URL, fetch: fetchCounter().f, random: () => seq[(r++) % seq.length] });
    const later = () => { sound.ctx.currentTime += 1; };
    sound.unlock();

    // Before the recordings have loaded: the synthesised roll.
    const osc0 = made.oscillators;
    const at0 = played.length;
    sound.rackRoll(1.2, 2, 1);
    sound.rackEnd(1);
    later();
    sound.pocket(8);
    check("F1 until the recordings load, the rack's roll and the run under the table are synthesised",
        made.oscillators > osc0 && played.slice(at0).every((x) => !x.sprite));

    await sound.loadSprite();

    const [loopStart, loopLength] = TABLE_SPRITE_LOOPS.roll;
    const onLoop = (x) => Boolean(x) && x.sprite && x.loop === true &&
        near(x.loopStart, loopStart + sound.sprite.shift) &&
        near(x.loopEnd, loopStart + loopLength + sound.sprite.shift) &&
        x.offset >= x.loopStart && x.offset < x.loopEnd;

    later();
    const osc1 = made.oscillators;
    const at1 = played.length;
    const now = sound.ctx.currentTime;
    const rolled = sound.rackRoll(1.2, 2, 2);
    const roll = played[at1];
    check("F2 once loaded, the rack's roll is the recording: the rolling loop, looped, from now",
        rolled === true && played.length === at1 + 1 && onLoop(roll) && near(roll.t, now + 0.005),
        JSON.stringify(roll));
    check("F3 played a touch slow, for a heavier ball than the recording's, and nothing synthesised",
        roll.rate > 0.8 && roll.rate < 0.95 && made.oscillators === osc1, JSON.stringify(roll));
    check("F4 it lasts the trip: stopped at its end, and the length given to start() means a loop can never run on",
        near(roll.stoppedAt, roll.t + 1.2 + 0.12) && roll.duration >= 1.2 && roll.duration <= 2,
        JSON.stringify(roll));
    sound.ctx.currentTime += 0.5;
    check("F5 rackEnd cuts it short when the ball stops",
        sound.rackEnd(2) === true && near(roll.stoppedAt, sound.ctx.currentTime + 0.08));

    later();
    const at2 = played.length;
    sound.pocket(8);
    const run = played[at2];
    const drop = played[played.length - 1];
    check("F6 a drop is followed by the same recording under the table, slower still, for the run",
        played.length === at2 + 2 && onLoop(run) && near(run.t, drop.t + 0.28) && run.rate < 0.8 &&
        near(run.stoppedAt, run.t + ROLL_AWAY_SECONDS + 0.05) &&
        TABLE_SPRITE_CLIPS.pocket.some(([s0]) => near(drop.offset, s0)),
        JSON.stringify({ run, drop }));

    later();
    const at3 = played.length;
    sound.setMuted(true);
    check("F7 muted: no roll, in the rack or under the table",
        sound.rackRoll(1, 3, 3) === false && sound.pocket(8) === false && played.length === at3 && !sound._rolls.has(3));
    sound.setMuted(false);

    // Two rolls never start alike.
    later(); sound.rackRoll(1, 2, 4);
    later(); sound.rackRoll(1, 2, 5);
    const [a, b] = played.slice(-2);
    check("F8 each roll starts from a different point in the loop", onLoop(a) && onLoop(b) && a.offset !== b.offset);
}

section("G. starting on an iPhone (2026-12-07)");

{
    // A context that starts suspended, as every browser makes it
    // before a gesture, and counts its resumes and silent primes.
    const { FakeContext, made } = fakeAudio();
    let resumes = 0;
    let primes = 0;
    class Suspended extends FakeContext {
        constructor() { super(); this.state = "suspended"; }
        resume() { resumes += 1; this.state = "running"; return Promise.resolve(); }
        createBufferSource() {
            made.sources += 1;
            return { buffer: null, connect(to) { this.to = to; }, start() { if (this.to && this.to.isDestination) { primes += 1; } } };
        }
    }
    const destinationNode = () => ({ connect() {}, isDestination: true });
    class Ctx extends Suspended {
        constructor() { super(); this.destination = destinationNode(); }
    }

    const listeners = [];
    const target = {
        addEventListener: (type, fn, options) => listeners.push({ type, fn, options }),
        removeEventListener: (type, fn) => {
            const i = listeners.findIndex((l) => l.type === type && l.fn === fn);
            if (i >= 0) { listeners.splice(i, 1); }
        }
    };
    const session = { type: "auto" };
    const sound = new SoundEngine({ AudioContextImpl: Ctx, storage: memoryStorage(), audioSession: session });
    const remove = sound.listenForGestures(target);
    const types = listeners.map((l) => l.type);

    check("G1 it listens for a finished tap - pointerup, touchend, click - as well as pointerdown and keys",
        ["pointerup", "touchend", "click", "pointerdown", "keydown"].every((t) => types.includes(t)),
        JSON.stringify(types));
    check("G2 in the capture phase and passive, so no control can hide a tap and no scroll waits",
        listeners.every((l) => l.options && l.options.capture === true && l.options.passive === true));

    const fire = (type) => listeners.filter((l) => l.type === type).forEach((l) => l.fn({ type }));

    fire("touchend");
    check("G3 a finished tap creates the context, resumes it and plays one silent sample in that tap",
        made.contexts === 1 && resumes === 1 && primes === 1 && sound.ctx.state === "running");
    check("G4 and asks iOS to play it as media, so the ringer switch does not silence it",
        session.type === "playback");

    fire("click"); fire("pointerup");
    check("G5 once playing, more taps change nothing", made.contexts === 1 && resumes === 1 && primes === 1);

    // A call, the lock screen or another app: iOS interrupts it.
    sound.ctx.state = "interrupted";
    fire("pointerup");
    check("G6 after an interruption the next tap resumes it", resumes === 2 && sound.ctx.state === "running");

    sound.setMuted(true);
    check("G7 muted: the page gives the phone's audio back (default session)", session.type === "auto");
    sound.setMuted(false);
    check("G8 unmuted: media playback again", session.type === "playback");

    remove();
    check("G9 and the listeners can be taken off", listeners.length === 0);

    const plain = new SoundEngine({ AudioContextImpl: Ctx, storage: memoryStorage(), audioSession: null });
    check("G10 without an audio session (not an iPhone) it simply plays",
        plain.unlock() === true && plain.ctx.state === "running");

    const main = readFileSync(new URL("../../main3d.js", import.meta.url), "utf8");
    check("G11 the game hands the window to listenForGestures, not a pointerdown of its own",
        /gameSound\.listenForGestures\(window\)/.test(main) &&
        !/addEventListener\("pointerdown",\s*unlockSound/.test(main));
}

// H. Wave 26 volume slider: setVolume drives master gain,
// mute still wins, unmute returns to the chosen volume.
{
    const { FakeContext } = fakeAudio();
    const sound = new SoundEngine({
        AudioContextImpl: FakeContext,
        storage: memoryStorage(), audioSession: null });
    sound.unlock();
    check("H1 default volume 0.9 on the master gain",
        sound.volume === 0.9 &&
        sound.master.gain.value === 0.9);
    sound.setVolume(0.4);
    check("H2 setVolume applies to master gain",
        sound.volume === 0.4 &&
        sound.master.gain.value === 0.4);
    sound.setMuted(true);
    sound.setVolume(0.25);
    check("H3 muted: gain stays 0, volume remembered",
        sound.master.gain.value === 0 &&
        sound.volume === 0.25);
    sound.setMuted(false);
    check("H4 unmute returns to chosen volume",
        sound.master.gain.value === 0.25);
    sound.setVolume(7);
    check("H5 volume clamps to 1", sound.volume === 1);
    sound.setVolume(Number.NaN);
    check("H6 non-finite volume changes nothing",
        sound.volume === 1);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
