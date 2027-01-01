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
    TABLE_SPRITE_CLIPS,
    TABLE_SPRITE_URL
} from "../../audio/SoundEngine.js";
import { MADE, makeCloth, RACK_LINKS } from "../../audio/madeSounds.js";
import { RACK } from "../../balls/RackUnderTable.js";
import { BALL_RETURN } from "../../balls/BallReturn.js";
import { BALL_RADIUS } from "../../physics/PhysicsConstants.js";
import ImpactListener, { IMPACT_THRESHOLD, meets } from "../../audio/ImpactListener.js";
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
        createBufferSource() { made.sources += 1; return node({ buffer: null, start() {}, stop() {} }); }
        createBuffer(ch, len) {
            const data = new Float32Array(len);
            return { length: len, getChannelData: () => data };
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

    check("A1 sound attempt creates/resumes context (459A Sir ball sound)",
        sound.strike(1) === true && made.contexts === 1);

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
    // <audio> element.
    const engine = readFileSync(new URL("../../audio/SoundEngine.js", import.meta.url), "utf8");
    // Two since 2026-12-08: the coin recording for the result card
    // is its own small file, so the sprite's offsets stay untouched.
    check("D3 the engine fetches two files, the table sprite and the coins, and never builds an <audio>",
        !/new Audio\(/.test(engine) &&
        (engine.match(/"\/sounds\/[a-z0-9-]+\.mp3"/g) || []).length === 2 &&
        /export const COINS_URL = "\/sounds\/coins-v2\.mp3";/.test(engine) &&
        TABLE_SPRITE_URL === "/sounds/table-sounds-v3.mp3");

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
    const total = Math.ceil(18.2 * RATE);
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

    // Before it has decoded, sounds made here play (madeSounds.js).
    // RE-BASELINED 2027-01-01: they are takes too, not oscillators.
    const oscBefore = made.oscillators;
    const ok3 = sound.clack(20);
    check("E3 until the takes are ready, a clack made here plays - a take, no electronic tone",
        ok3 === true && made.oscillators === oscBefore && played.length === 1 &&
        played[0].sprite === false && played[0].duration > 0.2);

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
    const { Ctx, made, played } = decodingAudio();
    const net = fetchCounter(false);
    const sound = new SoundEngine({ AudioContextImpl: Ctx, storage: memoryStorage(), spriteUrl: TABLE_SPRITE_URL, fetch: net.f });
    sound.unlock();
    const ok1 = await sound.loadSprite();
    for (let k = 0; k < 5; k += 1) { sound.unlock(); await sound.loadSprite(); }
    const osc = made.oscillators;
    const from = played.length;
    check("E14 a missing file: no error, and every table sound still plays, without one electronic tone",
        ok1 === false && sound.sprite === null &&
        [() => sound.strike(1), () => sound.strike(0.1), () => sound.clack(20), () => sound.clack(6), () => sound.clack(1),
            () => sound.smash(20), () => sound.cushion(9), () => sound.pocket(7), () => sound.rackClick(1, false),
            () => sound.rackClick(1, true), () => sound.rackRoll(2, 2.2, 1), () => sound.tap()]
            .every((play) => { sound.ctx.currentTime += 1; return play() === true; }) &&
        played.length === from + 12 && made.oscillators === osc);
    check("E15 and it is requested twice at most", net.calls.length === 2, String(net.calls.length));

    const bad = decodingAudio({ failDecode: true });
    const s2 = new SoundEngine({ AudioContextImpl: bad.Ctx, storage: memoryStorage(), spriteUrl: TABLE_SPRITE_URL, fetch: fetchCounter().f });
    s2.unlock();
    check("E16 an undecodable file is the same: synthesis", (await s2.loadSprite()) === false && s2.strike(1) === true);
}

{
    // The shipped file and its credits.
    const root = new URL("../../../../", import.meta.url);
    const isMp3 = (file) => file.subarray(0, 3).toString("latin1") === "ID3" ||
        (file[0] === 0xff && (file[1] & 0xe0) === 0xe0);
    // Both files live in the repository: a build made from it without
    // them played electronic tones on the live game for days.
    const mp3 = readFileSync(new URL(`public${TABLE_SPRITE_URL}`, root));
    const coins = readFileSync(new URL("public/sounds/coins-v2.mp3", root));
    const credits = readFileSync(new URL("public/sounds/CREDITS.txt", root), "utf8");
    check("E17 the sprite and the coins ship with the code, as MP3s, the sprite under 300 KB",
        isMp3(mp3) && isMp3(coins) && mp3.length < 300 * 1024 && mp3.length > 100 * 1024 && coins.length > 20 * 1024,
        `${mp3.length} ${coins.length}`);
    const ends = Object.values(TABLE_SPRITE_CLIPS).flat().map(([s0, d0]) => s0 + d0);
    check("E18 every take ends inside the 30 s sprite", Math.max(...ends) <= 30.0, String(Math.max(...ends)));
    check("E18b no take runs into the next one",
        Object.values(TABLE_SPRITE_CLIPS).flat().sort((a, b) => a[0] - b[0])
            .every(([s0, d0], i, all) => i === all.length - 1 || s0 + d0 < all[i + 1][0]));
    check("E19 the credits name every source recording, all CC0",
        ["204187", "62331", "350918", "332472", "42364", "443057", "882366", "425833", "640585", "418452", "634128"]
            .every((id) => credits.includes(`freesound.org/s/${id}/`)) &&
        /CC0 1\.0/.test(credits) && /table-sounds-v3\.mp3/.test(credits));
    const engine = readFileSync(new URL("../../audio/SoundEngine.js", import.meta.url), "utf8");
    const align = engine.slice(engine.indexOf("_alignSprite(buffer) {"), engine.indexOf("/** stop(), where the browser allows it"));
    check("E20 a roll swells, it has no hit: the search for each take's hit leaves it out",
        /Object\.entries\(TABLE_SPRITE_CLIPS\)/.test(align) && /if \(kind === "roll"\) \{\s*continue;/.test(align));
}

section("E2. soft to hard, from where it happens, on time (2027-01-01)");

{
    const { Ctx, played } = decodingAudio();
    const sound = new SoundEngine({ AudioContextImpl: Ctx, storage: memoryStorage(), spriteUrl: TABLE_SPRITE_URL, fetch: fetchCounter().f });
    sound.unlock();
    await sound.loadSprite();
    const kindOf = (play) => {
        sound.ctx.currentTime += 1;
        play();
        const { offset } = played[played.length - 1];
        return Object.keys(TABLE_SPRITE_CLIPS).find((k) => TABLE_SPRITE_CLIPS[k].some(([s0]) => near(s0, offset)));
    };
    check("E2.1 ball on ball has takes for a touch, for playing pace and for a hard hit",
        kindOf(() => sound.clack(1.5)) === "kiss" && kindOf(() => sound.clack(6)) === "knock" && kindOf(() => sound.clack(18)) === "clack");
    check("E2.2 a soft stroke and a full one are different takes, and so is the break",
        kindOf(() => sound.strike(0.1)) === "stroke" && kindOf(() => sound.strike(0.9)) === "strike" && kindOf(() => sound.smash(30)) === "smash");
    check("E2.3 the rack: a ball against a ball, and the first one against the end of the wires",
        kindOf(() => sound.rackClick(1, true)) === "rack" && kindOf(() => sound.rackClick(1, false)) === "stop");
    sound.ctx.currentTime += 1;
    const now = sound.ctx.currentTime;
    sound.pocket(9, null, 0.12);
    check("E2.4 a pot is set for the moment the ball meets the back of the pocket",
        near(played[played.length - 1].t, now + 0.125), String(played[played.length - 1].t - now));
}

{
    // A browser that can place a sound, and a table that lies on its
    // side: what is at the far end is heard on the right.
    const { Ctx } = decodingAudio();
    const pans = [];
    class Wide extends Ctx {
        createStereoPanner() { const p = { pan: { value: 0 }, connect() {} }; pans.push(p); return p; }
        createDelay() { return { delayTime: { value: 0 }, connect() {} }; }
    }
    const sound = new SoundEngine({ AudioContextImpl: Wide, storage: memoryStorage(), spriteUrl: TABLE_SPRITE_URL, fetch: fetchCounter().f });
    sound.unlock();
    const walls = pans.length;
    sound.clack(20, { x: 0, z: 4 });
    const none = pans.length;
    sound.panOf = (x, z) => z / 4;
    sound.ctx.currentTime += 1; sound.clack(20, { x: 0, z: 4 });
    sound.ctx.currentTime += 1; sound.clack(20, { x: 0, z: -4 });
    const [right, left] = pans.slice(none).map((p) => p.pan.value);
    check("E2.5 a hit is heard from where it is on the screen, and never from one ear alone",
        walls === 4 && none === walls && right > 0.3 && right <= 0.6 && near(left, -right), JSON.stringify({ walls, right, left }));
    sound.panOf = () => { throw new Error("no camera"); };
    sound.ctx.currentTime += 1;
    check("E2.6 a place that cannot be told is the middle, not silence", sound.clack(20, { x: 1, z: 1 }) === true);
}

{
    // The cloth: one sound while anything rolls, over by itself.
    const { Ctx, played } = decodingAudio();
    const stops = [];
    class Felt extends Ctx {
        createBufferSource() { const s = super.createBufferSource(); const stop = s.stop.bind(s); s.stop = (t) => { stops.push(t); stop(t); }; return s; }
    }
    const sound = new SoundEngine({ AudioContextImpl: Felt, storage: memoryStorage() });
    check("E2.7 nothing rolls: no sound, and no audio is started for it", sound.cloth(0) === false && sound.ctx === null);
    sound.unlock();
    const before = played.length;
    for (let k = 0; k < 30; k += 1) { sound.cloth(8); sound.ctx.currentTime += 1 / 60; }
    const t = sound.ctx.currentTime;
    check("E2.8 half a second of rolling is one looped sound, told to end a second after the last call",
        played.length === before + 1 && played[before].loop === true && Math.abs(stops[stops.length - 1] - (t + 1)) < 0.1, String(stops[stops.length - 1] - t));
    const told = stops.length;
    for (let k = 0; k < 30; k += 1) { sound.cloth(0); sound.ctx.currentTime += 1 / 60; }
    check("E2.9 once the balls lie still, nothing keeps it alive", stops.length === told && played.length === before + 1);
    sound.setMuted(true);
    check("E2.10 muted: no cloth", sound.cloth(9) === false);
}

{
    // What is made here follows the recordings: no note, a wave and a
    // half, and a room that dies away.
    const rate = 24000;
    const all = Object.entries(MADE).flatMap(([kind, takes]) => takes.map((make) => ({ kind, x: make(rate, Math.random) })));
    check("E2.11 every table sound can be made, none clips, none ends with a click",
        ["smash", "strike", "stroke", "clack", "knock", "kiss", "cushion", "pocket", "stop", "tap"].every((k) => MADE[k] && MADE[k].length > 0) &&
        all.every(({ x }) => x.every((v) => Number.isFinite(v) && Math.abs(v) <= 1) && Math.abs(x[x.length - 1]) < 0.002));
    const clack = all.find((a) => a.kind === "clack").x;
    const level = (from, to) => Math.sqrt(clack.slice(from * rate, to * rate).reduce((s, v) => s + v * v, 0) / ((to - from) * rate));
    check("E2.12 a made clack is over in a thousandth of a second and the room is still there after a tenth",
        level(0, 0.001) > 3.5 * level(0.02, 0.04) && level(0.02, 0.04) > level(0.1, 0.12) && level(0.1, 0.12) > 0.0005,
        [level(0, 0.001), level(0.02, 0.04), level(0.1, 0.12)].map((v) => v.toFixed(4)).join(" "));
    const cloth = makeCloth(rate, Math.random, 1);
    check("E2.13 the cloth is a ring: its end runs into its start",
        Math.abs(cloth[0] - cloth[cloth.length - 1]) < 0.15 && cloth.every((v) => Math.abs(v) <= 1));
}

{
    // The listener: on time, from the right place, the scratch too.
    const heard = [];
    const sound = {
        strike: (p, at) => heard.push(["strike", p, at]), clack: (s, at) => heard.push(["clack", s, at]),
        cushion: (s, at) => heard.push(["cushion", s, at]), pocket: (s, at, wait) => heard.push(["pocket", s, at, wait]),
        smash: (s, at) => heard.push(["smash", s, at]), cloth: (s) => heard.push(["cloth", s])
    };
    const hits = () => heard.filter((h) => h[0] !== "cloth");
    const felt = [];
    const cue = ball(0, 0, 3, 0, -6);
    const one = ball(1, -2.3, 4.6, -4, 4);
    const pockets = { pocketed: new Set(), animating: new Map() };
    const scene = { rack: { balls: [cue, one] }, pockets };
    const listener = new ImpactListener({ sound, haptics: { pocket: (s) => felt.push(s), strike() {} }, ballRadius: R, halfWidth: 2.4, halfLength: 4.8 });
    listener.update(scene);
    check("E2.14 the cloth hears how much is rolling", near(heard[0][1], Math.hypot(6, 4, 4)), JSON.stringify(heard));
    heard.length = 0;   // a cue ball first seen rolling is a strike; not what is looked at here

    // The game takes the body away and starts the drop; the drawn
    // drop leaves the moment of the knock on the record a frame later.
    const drop = { fromX: -2.4, fromZ: 4.7, elapsed: 0 };
    pockets.animating.set(one, drop); one.body = null;
    listener.update(scene);
    const early = hits().length;
    drop.knock = { at: 0.1, speed: 5.5 }; drop.elapsed = 1 / 60;
    listener.update(scene);
    const pot = hits()[0];
    check("E2.15 a pot is heard at the knock against the back wall, as hard as that knock, from that pocket",
        early === 0 && hits().length === 1 && pot[0] === "pocket" && pot[1] === 5.5 && near(pot[3], 0.1 - 1 / 60) && pot[2].x === -2.3 && pot[2].z === 4.6,
        JSON.stringify(hits()));
    pockets.animating.delete(one); pockets.pocketed.add(one);
    listener.update(scene); listener.update(scene);
    check("E2.16 and not a second time when the game counts it", hits().length === 1 && felt.length === 1);

    // The cue ball: dropped and parked at rest far away, never counted.
    cue.v = { x: 0, z: 0 }; cue.p = { x: 900, z: 900 };
    pockets.animating.set(cue, { fromX: 2.5, fromZ: -4.9, elapsed: 0, isCueBall: true });
    listener.update(scene); listener.update(scene);
    pockets.animating.delete(cue);
    listener.update(scene);
    check("E2.17 a scratch is heard too, and buzzes twice as it should",
        hits().length === 2 && hits()[1][0] === "pocket" && hits()[1][3] > 0 && felt[1] === true, JSON.stringify(hits()));
    pockets.animating.set(cue, { fromX: 2.5, fromZ: -4.9, elapsed: 0, isCueBall: true });
    listener.update(scene); listener.update(scene);
    check("E2.18 and heard again the next time", hits().length === 3);
}

{
    // Between two looks: a hit at playing speed is over, and the balls
    // well apart, by the time the table is looked at again.
    const heard = [];
    const sound = {
        strike: (p) => heard.push(["strike", p]), clack: (s) => heard.push(["clack", s]),
        cushion: (s) => heard.push(["cushion", s]), pocket: () => heard.push(["pocket"])
    };
    const look = (balls) => {
        heard.length = 0;
        const scene = { rack: { balls: balls.map((b) => b.ball) }, pockets: { pocketed: new Set() } };
        const listener = new ImpactListener({ sound, ballRadius: R, halfWidth: 2.4, halfLength: 4.8 });
        listener.update(scene);
        heard.length = 0;
        for (const b of balls) { b.ball.p = b.then.p; b.ball.v = b.then.v; }
        listener.update(scene);
        return heard.map((h) => h[0]);
    };
    const at = (number, x, z, vx, vz, then) => ({ ball: ball(number, x, z, vx, vz), then: { p: { x: then[0], z: then[1] }, v: { x: then[2], z: then[3] } } });
    // 18 u/s for a sixtieth of a second is 0.3: they met a third of the way.
    const gap = 2 * R + 0.1;
    check("E2.21 balls that met and parted between two looks are heard, once",
        JSON.stringify(look([at(0, 0, gap, 0, -18, [0, 2 * R, 0, -0.4]), at(1, 0, 0, 0, 0, [0, -0.195, 0, -17.5])])) === '["clack"]', JSON.stringify(heard));
    check("E2.22 the same next to a rail is still a ball, not the cushion",
        JSON.stringify(look([at(0, 2.2, gap, 0, -18, [2.2, 2 * R, 0, -0.4]), at(1, 2.2, 0, 0, 0, [2.2, -0.195, 0, -17.5])])) === '["clack"]', JSON.stringify(heard));
    check("E2.23 two balls that were never near each other are not a clack",
        !look([at(1, -1.5, -4.5, 0, -10, [-1.5, -4.53, 0, 8]), at(2, 1.5, -4.5, 0, -10, [1.5, -4.53, 0, 8])]).includes("clack"));
    check("E2.24 a fast ball is heard at a cushion it has already left",
        JSON.stringify(look([at(1, 0, -4.55, 0, -20, [0, -4.46, 0, 17])])) === '["cushion"]', JSON.stringify(heard));
    check("E2.25 struck into a ball close by: the cue and the ball, both",
        JSON.stringify(look([at(0, 0, 2 * R + 0.02, 0, 0, [0, 2 * R, 0, -0.3]), at(1, 0, 0, 0, 0, [0, -0.1, 0, -9])]).sort()) === '["clack","strike"]', JSON.stringify(heard));
    check("E2.26 meets(): coming, passing by, going apart, lying still",
        Math.abs(meets(0, 1, 0, -10, 0.5, 1) - 0.05) < 1e-9 && meets(0.6, 1, 0, -10, 0.5, 1) === Infinity &&
        meets(0, 1, 0, 10, 0.5, 1) === Infinity && meets(0, 1, 0, 0, 0.5, 1) === Infinity && meets(0, 1, 0, -10, 0.5, 0.01) === Infinity);
}

{
    // The break: one crack, not five clacks at once.
    const heard = [];
    const sound = {
        strike: () => heard.push("strike"), clack: () => heard.push("clack"), cushion: () => heard.push("cushion"),
        pocket: () => heard.push("pocket"), smash: (s, at) => heard.push(["smash", s, at])
    };
    const cue = ball(0, 0, 2 * R + 0.01, 0, -22);
    const pack = Array.from({ length: 6 }, (_, k) => ball(k + 1, ((k % 3) - 1) * 2 * R, -Math.floor(k / 3) * 2 * R));
    const scene = { rack: { balls: [cue, ...pack] }, pockets: { pocketed: new Set() } };
    const listener = new ImpactListener({ sound, ballRadius: R, halfWidth: 2.4, halfLength: 4.8 });
    listener.update(scene);
    heard.length = 0;
    cue.v = { x: 0, z: -3 };
    pack.forEach((b, k) => { b.v = { x: (k % 3) - 1, z: -4 - k }; });
    listener.update(scene);
    check("E2.19 the pack gives with one crack, as hard as the cue ball hit it",
        heard.length === 1 && heard[0][0] === "smash" && near(heard[0][1], 19) && Number.isFinite(heard[0][2].x), JSON.stringify(heard));
    pack[0].v = { x: 2, z: -4 }; pack[1].v = { x: -2, z: -5 };
    listener.update(scene);
    check("E2.20 two balls clicking apart afterwards are an ordinary clack", heard.length === 2 && heard[1] === "clack", JSON.stringify(heard));
}

section("F. a real ball rolling in the rack - single owner (Step488)");

{
    const { Ctx, made, played } = decodingAudio();
    const seq = [0.5, 0.25, 0.75];
    let r = 0;
    const sound = new SoundEngine({ AudioContextImpl: Ctx, storage: memoryStorage(), spriteUrl: TABLE_SPRITE_URL, fetch: fetchCounter().f, random: () => seq[(r++) % seq.length] });
    const later = () => { sound.ctx.currentTime += 1; };
    sound.unlock();

    // Before the recordings have loaded: a roll made here.
    const osc0 = made.oscillators;
    const at0 = played.length;
    sound.rackRoll(1.2, 2, 1);
    sound.rackEnd(1);
    const rackPlayed = played.slice(at0);
    later();
    const atPocket = played.length;
    sound.pocket(8);
    check("F1 until the recordings load, the rack's roll is made here, without an electronic tone, " +
        "and pocket() adds no roll to it",
        made.oscillators === osc0 && rackPlayed.length === 1 && near(rackPlayed[0].duration, 3.98) &&
        played.slice(at0).every((x) => !x.sprite && !x.loop) &&
        played.length === atPocket + 1 && played[atPocket].duration < 1);

    await sound.loadSprite();

    const wholeTrip = (x) => Boolean(x) && x.sprite && !x.loop &&
        TABLE_SPRITE_CLIPS.roll.some(([s0, d0]) => near(x.offset, s0 + sound.sprite.shift) && near(x.duration, d0));

    later();
    const osc1 = made.oscillators;
    const at1 = played.length;
    const now = sound.ctx.currentTime;
    const rolled = sound.rackRoll(1.2, 2, 2);
    const roll = played[at1];
    check("F2 once loaded, the rack's roll is a recording of a whole trip, from its start, from now, and no loop",
        rolled === true && played.length === at1 + 1 && wholeTrip(roll) && near(roll.t, now + 0.005),
        JSON.stringify(roll));
    check("F3 at its own pace, so the links are heard when they are passed, and nothing synthesised",
        roll.rate > 0.984 && roll.rate < 1.016 && made.oscillators === osc1, JSON.stringify(roll));
    check("F4 it lasts the trip: a ball with less far to go is stopped sooner",
        near(roll.stoppedAt, roll.t + 1.2 + 0.12), JSON.stringify(roll));
    sound.ctx.currentTime += 0.5;
    check("F5 rackEnd cuts it short when the ball stops",
        sound.rackEnd(2) === true && near(roll.stoppedAt, sound.ctx.currentTime + 0.08));

    later();
    const at2 = played.length;
    sound.pocket(8);
    const drop = played[played.length - 1];
    check("F6 Step488 a drop is the drop alone - no under-table roll " +
        "overlapping the rack's roll",
        played.length === at2 + 1 && !drop.loop &&
        TABLE_SPRITE_CLIPS.pocket.some(([s0]) => near(drop.offset, s0)),
        JSON.stringify({ drop }));

    later();
    const at3 = played.length;
    sound.setMuted(true);
    check("F7 muted: no rack roll, no drop",
        sound.rackRoll(1, 3, 3) === false && sound.pocket(8) === false && played.length === at3 && !sound._rolls.has(3));
    sound.setMuted(false);

    // Two rolls are never alike.
    later(); sound.rackRoll(1, 2, 4);
    later(); sound.rackRoll(1, 2, 5);
    const [a, b] = played.slice(-2);
    check("F8 two balls one after the other are two different rolls", wholeTrip(a) && wholeTrip(b) && a.offset !== b.offset);
}

{
    // The roll is heard moving, from where the ball comes out to where it stops.
    const { Ctx } = decodingAudio();
    const moves = [];
    class Wide extends Ctx {
        createStereoPanner() {
            return { connect() {}, pan: { value: 0, setValueAtTime(v) { moves.push(["from", v]); }, linearRampToValueAtTime(v, t) { moves.push(["to", v, t]); } } };
        }
    }
    const sound = new SoundEngine({ AudioContextImpl: Wide, storage: memoryStorage(), panOf: (x) => x / 2.4 });
    sound.unlock();
    sound.ctx.currentTime += 1;
    moves.length = 0;
    const now = sound.ctx.currentTime;
    sound.rackRoll(2, 2.2, 1, { from: { x: 1.8, z: 5.5 }, to: { x: -1.2, z: 5.5 } });
    check("F9 it moves with the ball, and takes as long",
        moves.length === 2 && near(moves[0][1], 0.375) && near(moves[1][1], -0.25) && near(moves[1][2], now + 0.005 + 2), JSON.stringify(moves));
    sound.ctx.currentTime += 1;
    check("F10 and without a place it still plays, from the middle", sound.rackRoll(2, 2.2, 2) === true && moves.length === 2);
}

{
    // What was wrong with the loop (the owner: not realistic): it was even, as a hiss is. A ball on metal
    // rails was measured at 2.5 to 3.4 dB from one 8 ms to the next, the loop at 1.4.
    let seed = 7;
    const made = MADE.roll[0](48000, () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; });
    const step = 384;
    const level = [];
    for (let i = step * 40; i + step < made.length * 0.75; i += step) {
        let sum = 0;
        for (let k = 0; k < step; k += 1) { sum += made[i + k] ** 2; }
        level.push(10 * Math.log10(sum / step + 1e-12));
    }
    const uneven = Math.sqrt(level.slice(15, -15).reduce((sum, v, i) => {
        const around = level.slice(i, i + 31).reduce((x, y) => x + y, 0) / 31;
        return sum + (v - around) ** 2;
    }, 0) / (level.length - 30));
    check("F11 the roll made here is as uneven as a real one", uneven > 2.3 && uneven < 5, uneven.toFixed(2));
    const part = (from, to) => level.slice(Math.round(level.length * from), Math.round(level.length * to)).reduce((x, y, i, all) => x + y / all.length, 0);
    // The rack's own measures (RackUnderTable.js), and a ball going along it.
    const size = RACK.SIZE;
    const ball = BALL_RADIUS * size;
    const straight = RACK.EXIT - RACK.BEND;
    const end = straight - 30 * ball - 0.2;
    const first = (RACK.OUT + ball + 0.02 - RACK.BEND) / size + Math.PI / 2 * RACK.BEND / size;
    const when = (way) => {
        let u = 0; let v = BALL_RETURN.SPEED; let t = 0;
        while (u < way) { v = Math.max(BALL_RETURN.MIN_SPEED, v - BALL_RETURN.DECEL / 2000); u += v / 2000; t += 1 / 2000; }
        return t;
    };
    const passed = [];
    for (let s0 = end + RACK.LINKS; s0 < straight + 0.01; s0 += RACK.LINKS) { passed.unshift(when(first + (straight - s0) / size)); }
    check("F13 the links are heard when the ball on the screen passes them",
        passed.length === RACK_LINKS.length && passed.every((t, i) => Math.abs(t - RACK_LINKS[i]) < 0.02),
        JSON.stringify(passed.map((t) => +t.toFixed(3))));
    const longest = when(first + (straight - end) / size);
    check("F14 and a take outlasts the longest way there is", TABLE_SPRITE_CLIPS.roll.every(([, d0]) => d0 > longest + 0.1), longest.toFixed(2));
    check("F12 and grows quieter as the ball slows", part(0, 0.25) - part(0.75, 1) > 4, (part(0, 0.25) - part(0.75, 1)).toFixed(1));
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
