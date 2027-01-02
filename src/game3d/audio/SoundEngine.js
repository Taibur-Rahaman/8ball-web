// ============================================================
// SOUND ENGINE (2026-12-07)
// ============================================================
//
// Every game sound plays here, through the Web Audio API: the cue
// strike, ball on ball, the break, ball on cushion, the drop into a
// pocket, balls rolling on the cloth and in the rack, a soft click
// for every button in the menus, and a short chime at the end of a
// game. The table sounds are public-domain recordings (see RECORDED
// SOUNDS below); each also has one made here from what those
// recordings measure (madeSounds.js), which plays until they have
// loaded. Nothing is copied from another game.
//
// ---- HOW IT BEHAVES ----
//   - Silent until the player touches the page: browsers refuse to
//     start audio before a user gesture, so unlock() runs on the
//     player's taps and keys (listenForGestures) and does nothing
//     before that. On an iPhone only a finished tap counts - see
//     listenForGestures - and the sound is asked to play like a
//     video, so the ringer switch does not silence it (unlock).
//   - Loudness follows impact speed, so a gentle kiss is quiet and
//     a break is loud, and so does the tone: a harder hit is a
//     brighter one. A small compressor keeps a break from clipping
//     when ten balls collide in the same instant.
//   - A sound comes from where it happens on the screen (panOf),
//     and the table stands in a room (_buildRoom).
//   - Mute is remembered on this device (localStorage, wrapped: a
//     private window simply forgets it).
//   - Never throws: a browser without Web Audio plays nothing.
//
// It plays sounds and nothing else. It reads no game state and the
// game never waits on it.
//
// ---- RECORDED SOUNDS (2026-12-07, new set 2027-01-01) ----
//
// The owner asked for realistic sounds: the synthesised tones read
// as electronic. So the table's sounds are real recordings - public-
// domain (CC0 1.0) takes of real pool tables from Freesound, cut into
// one small sprite (public/sounds/, about 290 KB). TABLE_SPRITE_CLIPS
// says where each take sits; public/sounds/CREDITS.txt names every
// source recording.
//
// He asked again on 2027-01-01. The live game had been playing the
// synthesised tones for days: the sprite was never in the repository,
// so a build made from it had none. It belongs in git with the code.
// And the first set was close-miked clicks cut off after a tenth of a
// second, with a cue strike several times as loud as the balls. The
// new one is cut from whole games on real tables, soft to hard.
//
// Then the roll in the rack (same day: "not realistic"). It was a
// second and a half of a rolling ball, its level evened out, going
// round and round. What makes a roll a roll is that it is never even:
// measured, a ball on metal rails is twice as uneven as that loop was,
// and far lower in tone. Now each roll is one whole trip along the
// rack, in step with the ball on the screen (rackRoll).
//
//   - It loads once, after the first tap (unlock), so nothing is
//     downloaded before the player touches the page.
//   - Until it has loaded, or wherever it cannot (offline, a decode
//     error, no fetch), sounds made here play instead (madeSounds.js).
//     The game is never silent because of the network.
//   - Each sound picks one of several takes, never the same one
//     twice running, at a slightly different speed, so a break is
//     not one sample repeated ten times.
//   - A soft touch between balls plays a soft take, not a quiet copy
//     of a hard one. The same goes for a soft stroke.
//   - The end-of-game chime is synthesised as a marimba, a bar of
//     wood, instead of a sine bell.
//
// The audio file is fetched; it is never trusted for anything but
// sound, and a failure is swallowed.

import { withBase } from "../../basePath.js";
import { MADE, makeCloth } from "./madeSounds.js";

const STORAGE_KEY = "arena.sound";

/**
 * Where each take sits in the sprite: [start, duration] in seconds.
 * Cut by the sound tooling from the CC0 recordings listed in
 * public/sounds/CREDITS.txt; each take begins 3 ms before its hit.
 *
 * Since v3 (2027-01-01) every kind has takes for how hard it is hit,
 * and each keeps the room it was recorded in: real balls are heard
 * for a quarter of a second, in a room, and a click cut off after a
 * tenth of one is what made the old set sound small and dry.
 *
 *   smash    the pack breaking, or a hard hit into a cluster
 *   strike   the cue, a full stroke      stroke   a soft one
 *   clack    ball on ball, hard          knock    at playing pace
 *   kiss     two balls just touching
 *   cushion  rubber and the wood of the rail behind it
 *   pocket   a ball dropping in and knocking to rest
 *   rack     a ball arriving at the balls that lie in the rack
 *   stop     the first one, against the round end of the wires
 *   tap      a button
 *   roll     a ball's whole way along the rack (see rackRoll)
 */
export const TABLE_SPRITE_CLIPS = Object.freeze({
    smash: Object.freeze([[0.05, 0.523], [0.645, 0.503], [1.22, 0.463]]),
    strike: Object.freeze([[1.755, 0.343], [2.17, 0.343], [2.585, 0.343]]),
    stroke: Object.freeze([[3, 0.303], [3.375, 0.303], [3.75, 0.303]]),
    clack: Object.freeze([
        [4.125, 0.363], [4.56, 0.363], [4.995, 0.363], [5.43, 0.363],
        [5.865, 0.363]
    ]),
    knock: Object.freeze([
        [6.3, 0.323], [6.695, 0.323], [7.09, 0.323], [7.485, 0.323],
        [7.88, 0.323], [8.275, 0.323]
    ]),
    kiss: Object.freeze([
        [8.67, 0.273], [9.015, 0.273], [9.36, 0.273], [9.705, 0.273],
        [10.05, 0.273]
    ]),
    cushion: Object.freeze([
        [10.395, 0.303], [10.77, 0.303], [11.145, 0.303],
        [11.52, 0.303], [11.895, 0.303]
    ]),
    pocket: Object.freeze([
        [12.27, 0.863], [13.205, 0.703], [13.98, 0.803], [14.855, 0.783]
    ]),
    rack: Object.freeze([[15.71, 0.42], [16.2, 0.42], [16.69, 0.42]]),
    stop: Object.freeze([[17.18, 0.46]]),
    tap: Object.freeze([[17.71, 0.083]]),
    roll: Object.freeze([[17.865, 3.98], [21.915, 3.98], [25.965, 3.98]])
});

/**
 * The sprite the browser build serves (public/sounds/). A new name
 * for every new set, so no cache serves the old file in its place.
 */
export const TABLE_SPRITE_URL = withBase("/sounds/table-sounds-v3.mp3");

/**
 * Coins poured from a jar (2026-12-08): a real recording, for the
 * coin shower on the result card. Its own small file, so the table
 * sprite and every offset in it stay as they are. See CREDITS.txt.
 * v2 is the same recording under a new name: while v1 was missing
 * from the site, the server answered with the web page, and phones
 * that kept that answer would be handed it again.
 */
export const COINS_URL = withBase("/sounds/coins-v2.mp3");

/** Seconds from the shower starting to the first coins landing. */
export const COINS_LEAD = 0.85;

/**
 * How hard a hit has to be (0..1, see loudness) for each set of
 * takes. The harder two balls meet, the shorter they touch and the
 * brighter they sound, so a soft hit is not a hard one turned down.
 */
const KNOCK_FROM = 0.27;
const CLACK_FROM = 0.5;

/** Cue power (0..1) below which a soft stroke is heard. */
const STRIKE_FROM = 0.3;

/**
 * Where it comes from: how much of the space between the ears the
 * table takes up, and the walls of the room it stands in - a faint
 * echo from each side: [seconds, level, left -1 .. right 1].
 */
const TABLE_WIDTH = 0.5;
const WALLS = Object.freeze([
    Object.freeze([0.013, 0.15, -0.9]), Object.freeze([0.019, 0.14, 0.9]),
    Object.freeze([0.031, 0.1, -0.7]), Object.freeze([0.043, 0.09, 0.7])
]);

/** The cloth under rolling balls: loudest, and the pace it starts at. */
const CLOTH_LEVEL = 0.042;
const CLOTH_FROM = 0.35;

/** How far a decoder may have shifted the takes, either way (s). */
const ALIGN_SEARCH = 0.06;

/**
 * The gestures that may start audio: a finished tap on a phone
 * (pointerup, touchend, click), a mouse press, a key.
 */
const GESTURES = Object.freeze(["pointerdown", "pointerup", "touchend", "click", "keydown"]);

/** At most this many sounds start inside any 60 ms window. */
const MAX_VOICES = 10;

/**
 * The loudness of a roll in the rack: about 10 dB under a drop, as a
 * phone's small speaker plays them. It lasts for seconds, so it stays
 * well behind the hits.
 */
const ROLL_LEVEL = 0.125;
const VOICE_WINDOW = 0.06;

/** Ball speed (units/s) that plays at full loudness. */
const FULL_SPEED = 26;

function safeStorage() {
    try {
        return typeof localStorage !== "undefined" ? localStorage : null;
    } catch {
        return null;
    }
}

const clamp01 = (v) => Math.max(0, Math.min(1, v));

/** Impact speed -> 0..1 loudness, with a floor so a touch is heard. */
export function loudness(speed, full = FULL_SPEED) {
    const s = Number(speed);
    if (!(s > 0)) {
        return 0;
    }
    return Math.max(0.05, Math.pow(clamp01(s / full), 0.66));
}

export default class SoundEngine {

    /**
     * @param {object} [options]
     * @param {Function} [options.AudioContextImpl] - injectable for tests
     * @param {object} [options.storage] - getItem/setItem
     * @param {Function} [options.random]
     */
    constructor(options = {}) {

        const win = typeof window !== "undefined" ? window : null;

        this.AC = options.AudioContextImpl !== undefined
            ? options.AudioContextImpl
            : (win && (win.AudioContext || win.webkitAudioContext)) || null;

        this.storage = options.storage !== undefined ? options.storage : safeStorage();
        this.random = options.random || Math.random;

        // iOS 17+ (navigator.audioSession): how the page's audio sits
        // with the ringer switch and other apps. Null elsewhere.
        this.audioSession = options.audioSession !== undefined
            ? options.audioSession
            : (typeof navigator !== "undefined" && navigator.audioSession) || null;

        // The recorded takes. Null spriteUrl keeps the engine purely
        // synthesised (the tests, and any build without the file).
        this.spriteUrl = options.spriteUrl !== undefined ? options.spriteUrl : null;
        this.fetchImpl = options.fetch !== undefined
            ? options.fetch
            : (typeof fetch === "function" ? (...args) => fetch(...args) : null);

        /** The coin recording: where it is, and the decoded sound. */
        this.coinsUrl = options.coinsUrl !== undefined ? options.coinsUrl : null;
        this.coinBuffer = null;
        this._coinsLoading = null;
        this._coinsAttempts = 0;

        /** The decoded sprite and each take's start in it, once loaded. */
        this.sprite = null;
        this._spriteLoading = null;
        this._spriteAttempts = 0;
        this._lastTake = {};

        this.ctx = null;
        this.master = null;

        /** What the table plays into: the master, and the room. */
        this.table = null;

        /**
         * Where on the screen a place on the table is: (x, z) -> -1
         * (left edge) .. 1 (right edge). The game sets it, because the
         * table stands upright on one screen and lies on another.
         * Without it everything comes from the middle.
         */
        this.panOf = typeof options.panOf === "function" ? options.panOf : null;

        this._noise = null;
        this._starts = [];

        /** Takes made here, for as long as there are no recordings. */
        this._madeTakes = new Map();

        /** The cloth under the balls while they roll (see cloth). */
        this._cloth = null;

        /** Rolls in the rack still sounding, by the rack's id. */
        this._rolls = new Map();

        this.volume = 0.9;
        this.muted = false;

        try {
            this.muted = Boolean(this.storage) &&
                this.storage.getItem(STORAGE_KEY) === "off";
        } catch {
            this.muted = false;
        }

        this.onChange = null;

    }

    /** True once audio can actually play. */
    get ready() {
        return Boolean(this.ctx) && this.ctx.state !== "closed";
    }

    /**
     * Creates or resumes the audio context. Call from a user gesture;
     * before one, browsers keep it suspended.
     */
    unlock() {

        if (!this.AC) {
            return false;
        }

        // On an iPhone web audio follows the ringer switch by default:
        // with the phone on silent the game made no sound at all,
        // though a video plays. While the sound is on it asks to play
        // as media instead (2026-12-07). Before the context exists, so
        // it starts that way.
        this._applyAudioSession();

        try {

            if (!this.ctx) {

                this.ctx = new this.AC();

                const comp = this.ctx.createDynamicsCompressor();
                comp.threshold.value = -14;
                comp.knee.value = 10;
                comp.ratio.value = 6;
                comp.attack.value = 0.002;
                comp.release.value = 0.12;
                comp.connect(this.ctx.destination);

                this.master = this.ctx.createGain();
                this.master.gain.value = this.muted ? 0 : this.volume;
                this.master.connect(comp);

                this.table = this._buildRoom();

            }

            // Suspended until a tap, and on an iPhone "interrupted" again
            // after a call, the lock screen or another app's audio.
            // Either way it is resumed here, in the tap: the only place
            // a browser allows it.
            if (this.ctx.state !== "running" && this.ctx.state !== "closed" &&
                typeof this.ctx.resume === "function") {
                const resumed = this.ctx.resume();
                if (resumed && typeof resumed.catch === "function") {
                    resumed.catch(() => {});
                }
                this._primeOutput();
            }

            // The first tap is also when the recordings are fetched.
            this.loadSprite();
            this.loadCoins();

            return true;

        } catch {

            this.ctx = null;
            return false;

        }

    }

    /**
     * Listens for the gestures that let audio start, and unlocks on
     * each until the sound is playing.
     *
     * An iPhone (Safari, and Chrome, which is Safari underneath)
     * only lets audio start in a finished tap: the finger lifting
     * (touchend, pointerup) or the click after it - never the finger
     * going down. The game used to unlock on pointerdown alone, so
     * on an iPhone the sound never started. All of them are heard
     * now, in the capture phase so a control that stops its own
     * events cannot hide one, and passive so no scroll waits on it.
     *
     * It stays on: an iPhone suspends the audio again after a call,
     * the lock screen or another app, and the next tap brings it
     * back. Once playing, a tap costs one comparison.
     *
     * @param {EventTarget} [target] - the window
     * @returns {Function} removes the listeners
     */
    listenForGestures(target = typeof window !== "undefined" ? window : null) {

        if (!target || typeof target.addEventListener !== "function") {
            return () => {};
        }

        const onGesture = () => {
            if (this.ctx && this.ctx.state === "running") {
                // Playing. A sprite that failed to arrive is asked
                // for again (twice at most, see loadSprite).
                if (!this.sprite) {
                    this.loadSprite();
                    this.loadCoins();
                }
                return;
            }
            this.unlock();
        };

        const options = { capture: true, passive: true };

        for (const type of GESTURES) {
            target.addEventListener(type, onGesture, options);
        }

        return () => {
            for (const type of GESTURES) {
                target.removeEventListener(type, onGesture, options);
            }
        };

    }

    /**
     * iOS 17+: "playback" while the sound is on, so it plays like a
     * video - through the ringer switch, pausing music from other
     * apps, as any media does - and the page's default ("auto")
     * when muted. Nothing happens where there is no audioSession.
     */
    _applyAudioSession() {

        const session = this.audioSession;

        if (!session) {
            return;
        }

        try {
            const want = this.muted ? "auto" : "playback";
            if (session.type !== want) {
                session.type = want;
            }
        } catch {
            // not this browser
        }

    }

    /**
     * Plays one silent sample, inside the tap. Older iPhones only
     * open their audio output once something has played in a
     * gesture; anywhere else it is inaudible and costs nothing.
     */
    _primeOutput() {

        try {
            const ctx = this.ctx;
            const buffer = ctx.createBuffer(1, 1, ctx.sampleRate || 44100);
            const src = ctx.createBufferSource();
            src.buffer = buffer;
            src.connect(ctx.destination);
            src.start(0);
        } catch {
            // nothing to prime
        }

    }

    setMuted(muted) {

        this.muted = Boolean(muted);

        try {
            if (this.storage) {
                this.storage.setItem(STORAGE_KEY, this.muted ? "off" : "on");
            }
        } catch {
            // a private window: muted for this visit only
        }

        if (this.master && this.ctx) {
            const g = this.master.gain;
            const t = this.ctx.currentTime;
            g.cancelScheduledValues(t);
            g.setTargetAtTime(this.muted ? 0 : this.volume, t, 0.02);
        }

        // Muted, the page goes back to the default and stops holding
        // the phone's audio, so music from another app can play.
        this._applyAudioSession();

        if (typeof this.onChange === "function") {
            this.onChange(this.muted);
        }

        return this.muted;

    }

    toggle() {
        return this.setMuted(!this.muted);
    }

    /**
     * Master volume 0..1 (Wave 26 settings slider, stored as
     * the soundVolume preference percent). Mute still wins:
     * while muted the gain stays 0 and the new volume is what
     * unmuting returns to. Non-finite input changes nothing.
     */
    setVolume(volume) {

        const value = Number(volume);
        if (!Number.isFinite(value)) {
            return this.volume;
        }
        this.volume = Math.max(0, Math.min(1, value));

        if (this.master && this.ctx) {
            const g = this.master.gain;
            const t = this.ctx.currentTime;
            g.cancelScheduledValues(t);
            g.setTargetAtTime(this.muted ? 0 : this.volume, t, 0.02);
        }

        return this.volume;

    }

    // --------------------------------------------------------
    // The room
    // --------------------------------------------------------

    /**
     * The table's own channel: straight to the master, and a faint
     * echo of it from the wall on either side (WALLS). With
     * headphones the table then stands in a room instead of inside
     * the head; out of a phone's one small speaker it is hardly
     * there. Where a browser lacks a part of it, it is left out.
     */
    _buildRoom() {

        const ctx = this.ctx;
        const table = ctx.createGain();
        table.gain.value = 1;
        table.connect(this.master);

        if (typeof ctx.createDelay !== "function" ||
            typeof ctx.createStereoPanner !== "function") {
            return table;
        }

        try {

            for (const [seconds, level, side] of WALLS) {

                const way = ctx.createDelay(0.1);
                way.delayTime.value = seconds;
                const plaster = ctx.createBiquadFilter();
                plaster.type = "lowpass";
                plaster.frequency.value = 3200;
                plaster.Q.value = 0.5;
                const gain = ctx.createGain();
                gain.gain.value = level;
                const ear = ctx.createStereoPanner();
                ear.pan.value = side;

                table.connect(way);
                way.connect(plaster);
                plaster.connect(gain);
                gain.connect(ear);
                ear.connect(this.master);

            }

        } catch {
            // no walls: the sound itself is untouched
        }

        return table;

    }

    /** Where a sound at `at` ({x, z} on the table) goes in. */
    _place(at) {

        if (!at || !this.panOf || typeof this.ctx.createStereoPanner !== "function") {
            return this.table;
        }

        try {
            const pan = Number(this.panOf(at.x, at.z));
            if (!Number.isFinite(pan)) {
                return this.table;
            }
            const node = this.ctx.createStereoPanner();
            node.pan.value = Math.max(-1, Math.min(1, pan)) * TABLE_WIDTH;
            node.connect(this.table);
            return node;
        } catch {
            return this.table;
        }

    }

    /** Where a sound that travels goes in: `way` is {from, to}. */
    _along(way, t, seconds) {

        const node = way ? this._place(way.from) : this.table;

        if (node === this.table || !way.to || !node.pan ||
            typeof node.pan.linearRampToValueAtTime !== "function") {
            return node;
        }

        const end = Number(this.panOf(way.to.x, way.to.z));

        if (Number.isFinite(end)) {
            node.pan.setValueAtTime(node.pan.value, t);
            node.pan.linearRampToValueAtTime(Math.max(-1, Math.min(1, end)) * TABLE_WIDTH, t + seconds);
        }

        return node;

    }

    // --------------------------------------------------------
    // The sounds
    // --------------------------------------------------------
    //
    // Each is a take (_take): a recording, or one made here until the
    // recordings are there. `at` is where on the table it happens.

    /** The cue tip meeting the cue ball. `power` 0..1. */
    strike(power, at = null) {

        const p = clamp01(power);
        const t = this._start();

        if (t === null) {
            return false;
        }

        // A soft stroke is a duller sound as well as a quieter one.
        return this._take(p < STRIKE_FROM ? "stroke" : "strike", t,
            0.24 + 0.76 * Math.pow(p, 0.75), 0.03,
            { at, top: 2600 + 15000 * p, pace: 0.97 + 0.05 * p });

    }

    /** Ball on ball. `speed` in units/s. */
    clack(speed, at = null) {

        const g = loudness(speed);
        const t = g > 0 ? this._start() : null;

        if (t === null) {
            return false;
        }

        const kind = g < KNOCK_FROM ? "kiss" : g < CLACK_FROM ? "knock" : "clack";

        return this._take(kind, t, g, 0.035, { at, top: 3600 + 15000 * g, pace: 0.97 + 0.05 * g });

    }

    /**
     * The pack giving way: many balls jolted in the same instant
     * (ImpactListener). One crack; the clicks after it, as the balls
     * part, are ordinary clacks.
     */
    smash(speed, at = null) {

        const g = loudness(speed);
        const t = g > 0 ? this._start() : null;

        if (t === null) {
            return false;
        }

        return this._take("smash", t, g, 0.03, { at, top: 4500 + 15000 * g });

    }

    /**
     * Ball on cushion: soft rubber, and the wood behind it. On a real
     * table it is far quieter than two balls meeting at that speed.
     */
    cushion(speed, at = null) {

        const g = loudness(speed);
        const t = g > 0 ? this._start() : null;

        if (t === null) {
            return false;
        }

        return this._take("cushion", t, 0.58 * g, 0.07, { at, top: 900 + 3600 * g, pace: 0.96 + 0.08 * g });

    }

    /**
     * A ball dropping into a pocket: the knock against the back of
     * it, then the ball coming to rest down there.
     *
     * The knock is as hard as the ball was fast. What follows is the
     * fall, and that is the same for every ball.
     *
     * @param {number} speed - units/s as it meets the back wall
     * @param {object} [at]
     * @param {number} [wait] - seconds until it does (ImpactListener)
     */
    pocket(speed = 10, at = null, wait = 0) {

        const g = loudness(speed);
        const now = this._start();

        if (now === null) {
            return false;
        }

        const t = now + Math.max(0, Math.min(0.5, Number(wait) || 0));

        // Step488 single roll owner: the drop alone. The old
        // under-table roll started here overlapped the rack's own
        // roll (balls/BallReturn.js rackRoll, started when the ball
        // visibly emerges from the entry hood and ended when it
        // stops), so two rolls sounded at once and neither matched
        // the visible motion. The rack owns rolling sound now.

        return this._take("pocket", t, 0.5 + 0.5 * g, 0.03, { at, rest: 0.72 });

    }

    /**
     * The cloth under everything that rolls: one low, soft sound for
     * the whole table. Called in every frame with how much is rolling
     * (ImpactListener); nobody has to end it. When the calls stop, or
     * the balls do, it fades and is gone.
     *
     * @param {number} speed - units/s; several balls added as power
     */
    cloth(speed) {

        const ctx = this.ctx;

        if (this.muted || !ctx || ctx.state !== "running" || !this.table ||
            !(speed > CLOTH_FROM) && !this._cloth) {
            return false;
        }

        const now = ctx.currentTime;

        try {

            if (!this._cloth) {

                if (!this._clothBuffer) {
                    const made = makeCloth(ctx.sampleRate || 44100, this.random);
                    this._clothBuffer = ctx.createBuffer(1, made.length, ctx.sampleRate || 44100);
                    this._clothBuffer.getChannelData(0).set(made);
                }

                const src = ctx.createBufferSource();
                src.buffer = this._clothBuffer;
                src.loop = true;
                const top = ctx.createBiquadFilter();
                top.type = "lowpass";
                top.Q.value = 0.5;
                const env = ctx.createGain();
                env.gain.value = 0;
                src.connect(top);
                top.connect(env);
                env.connect(this.table);
                src.start(now, this.random() * 1.5);

                const mine = { src, top, env, next: 0 };
                src.onended = () => {
                    if (this._cloth === mine) {
                        this._cloth = null;
                    }
                };
                this._cloth = mine;

            }

            // Twenty times a second is enough for a sound this soft.
            if (now < this._cloth.next) {
                return true;
            }

            const { src, top, env } = this._cloth;
            const pace = speed > CLOTH_FROM ? speed : 0;

            this._cloth.next = now + 0.05;
            top.frequency.setTargetAtTime(350 + 70 * Math.min(20, pace), now, 0.08);
            env.gain.cancelScheduledValues(now);
            env.gain.setTargetAtTime(CLOTH_LEVEL * (1 - Math.exp(-pace / 11)), now, 0.06);
            // If no more calls come, it is silent in half a second...
            env.gain.setTargetAtTime(0, now + 0.25, 0.08);
            // ...and over in one, which every call puts off again for
            // as long as something rolls.
            if (pace > 0) {
                src.stop(now + 1);
            }

            return true;

        } catch {
            this._cloth = null;
            return false;
        }

    }

    // --------------------------------------------------------
    // The rack (2026-12-07)
    // --------------------------------------------------------
    //
    // A potted ball comes out into the rack and rolls along it until
    // it stops (balls/BallReturn.js). The rack asks for the roll when
    // the ball comes out, ends it when the ball stops, and plays the
    // knock as it lands.

    /**
     * A ball rolling along the wire rack (2027-01-01).
     *
     * Every ball comes out at the same pace and slows the same way
     * (balls/BallReturn.js), so a take is one whole trip, from the
     * start: out from under the wood, over each link of the wires at
     * the moment the ball on the screen passes it, quieter and duller
     * as it slows. A ball with less far to go is simply stopped sooner.
     * No loop, and nothing evened out: see RECORDED SOUNDS.
     *
     * Runs `seconds` unless rackEnd(id) stops it first.
     *
     * @param {number} seconds - how long the trip should take
     * @param {number} speed - units/s as it comes out
     * @param {number} [id] - the rack's name for this roll
     * @param {object} [way] - {from, to}: the {x, z} where it comes
     *   out and where it stops. It is heard moving from one to the other
     */
    rackRoll(seconds, speed, id, way = null) {

        // Single owner: a roll re-asked under an id already sounding
        // replaces it, never doubles it.
        if (id !== undefined && id !== null && this._rolls.has(id)) {
            this.rackEnd(id);
        }

        const t = this._start();

        if (t === null) {
            return false;
        }

        try {

            const take = this._pick("roll");

            if (!take) {
                return false;
            }

            const length = Math.max(0.08, Math.min(take.duration, Number(seconds) || 0));
            const pace = Math.max(0.3, Math.min(4, Number(speed) || 0));

            const src = this.ctx.createBufferSource();
            src.buffer = take.buffer;

            // Hardly any: the links have to come when they are seen.
            if (src.playbackRate) {
                src.playbackRate.value = 1 + (this.random() * 2 - 1) * 0.015;
            }

            const level = ROLL_LEVEL * (0.6 + 0.4 * clamp01(pace / 2.2));
            const env = this.ctx.createGain();
            env.gain.setValueAtTime(level, t);
            env.gain.setValueAtTime(level, t + length);
            env.gain.linearRampToValueAtTime(0.0001, t + length + 0.08);

            src.connect(env);
            env.connect(this._along(way, t, length));

            src.start(t, take.offset, take.duration);
            this._stopAt(src, t + length + 0.12);

            if (id !== undefined && id !== null) {
                this._rolls.set(id, { env, src });
            }

            return true;

        } catch {
            return false;
        }

    }

    /** The ball has stopped: its roll fades out now. */
    rackEnd(id) {

        const roll = this._rolls.get(id);

        if (!roll) {
            return false;
        }

        this._rolls.delete(id);

        try {
            const now = this.ctx.currentTime;
            const gain = roll.env.gain;
            // Held where it is, so the fade starts from the roll's
            // present level (cancelling alone can step it back up).
            if (typeof gain.cancelAndHoldAtTime === "function") {
                gain.cancelAndHoldAtTime(now);
            } else {
                gain.cancelScheduledValues(now);
            }
            gain.setTargetAtTime(0.0001, now, 0.012);
            roll.src.stop(now + 0.08);
        } catch {
            // Already stopped: nothing to fade.
        }

        return true;

    }

    /**
     * The ball landing: against the ball before it, or the first one
     * against the round end of the wires. The wires answer, and the
     * ball, knocked back a little, touches once more.
     *
     * @param {number} speed - units/s as it lands
     * @param {boolean} onBall
     * @param {object} [at] - {x, z} where it lands
     */
    rackClick(speed, onBall, at = null) {

        // Louder than two balls meeting at that speed on the table
        // would be (see clack): it stands clear of the roll it ends.
        const g = Math.min(1, Math.max(0.27, loudness(speed) * 2.6));
        const t = this._start();

        if (t === null) {
            return false;
        }

        return this._take(onBall ? "rack" : "stop", t, g, 0.04, { at });

    }

    /** A button press anywhere in the menus: short and soft. */
    tap() {

        const t = this._start();

        if (t === null) {
            return false;
        }

        return this._take("tap", t, 0.3, 0.02);

    }

    /**
     * The shot clock's last five seconds (2026-12-08): one dry tick
     * a second, a little higher and sharper on the last two, like a
     * clock being wound tighter. Synthesised, short, and quiet
     * enough to sit under the table sounds.
     *
     * @param {number} secondsLeft - 5, 4, 3, 2 or 1
     */
    tick(secondsLeft = 5) {

        const t = this._start();

        if (t === null) {
            return false;
        }

        const late = secondsLeft <= 2;

        this._tone(t, { type: "square", freq: late ? 1900 : 1500, freqEnd: late ? 1500 : 1200, decay: 0.03, gain: late ? 0.16 : 0.12 });
        this._noiseHit(t, { type: "bandpass", freq: 3200, q: 2.2, decay: 0.012, gain: late ? 0.14 : 0.1 });

        return true;

    }

    /** End of a game: rising for a win, falling otherwise. */
    chime(win) {

        const t = this._start();

        if (t === null) {
            return false;
        }

        // A marimba: a bar of wood. Its sound is the fundamental, an
        // overtone four times higher that dies at once, and the
        // knock of the mallet.
        const notes = win ? [523.25, 659.25, 783.99, 1046.5] : [392, 311.13];

        notes.forEach((f, i) => {
            const at = t + i * 0.12;
            this._tone(at, { type: "sine", freq: f, decay: win ? 0.55 : 0.7, gain: 0.34, attack: 0.002 });
            this._tone(at, { type: "sine", freq: f * 3.93, decay: 0.07, gain: 0.12, attack: 0.001 });
            this._noiseHit(at, { type: "bandpass", freq: 1800, q: 1.2, decay: 0.012, gain: 0.08 });
        });

        return true;

    }

    /**
     * Coins pouring into the prize (2026-12-08), to go with the coin
     * shower on the result card: a run of small metal clinks as the
     * coins land, closing on one bright ring. A recording of real
     * coins when it has loaded (2026-12-08, "more realistic");
     * otherwise made here from tones.
     *
     * A coin's ring is a pair of high partials that are not in tune
     * with each other, cut short; each clink is tuned a little
     * differently so the run does not sound like one coin repeated.
     *
     * @param {number} [count]   - how many clinks
     * @param {number} [first]   - seconds until the first coin lands
     * @param {number} [spread]  - seconds from the first clink to the last
     */
    coins(count = 16, first = 1.05, spread = 1.7) {

        const t = this._start();

        if (t === null) {
            return false;
        }

        // The real thing when it has loaded: coins poured from a jar,
        // light at first and then heavy, as the shower is.
        if (this.coinBuffer) {

            try {

                const source = this.ctx.createBufferSource();
                source.buffer = this.coinBuffer;

                const level = this.ctx.createGain();
                level.gain.value = 0.85;

                source.connect(level);
                level.connect(this.master);
                source.start(t + COINS_LEAD);

                return true;

            } catch {
                // fall through to the synthesised clinks
            }

        }

        const n = Math.max(1, Math.min(24, Math.round(count)));

        for (let i = 0; i < n; i += 1) {

            const at = t + first + (n === 1 ? 0 : (i / (n - 1)) * spread) +
                this.random() * 0.04;
            const f = 3100 + this.random() * 1900;
            const level = 0.13 + this.random() * 0.09;

            this._tone(at, { type: "sine", freq: f, decay: 0.11, gain: level, attack: 0.001 });
            this._tone(at, { type: "sine", freq: f * 1.52, decay: 0.07, gain: level * 0.6, attack: 0.001 });
            this._noiseHit(at, { type: "highpass", freq: 6000, q: 0.7, decay: 0.008, gain: 0.06 });

        }

        // the last coin: longer, brighter, two notes a fifth apart
        const end = t + first + spread + 0.12;

        this._tone(end, { type: "sine", freq: 2637, decay: 0.6, gain: 0.28, attack: 0.002 });
        this._tone(end, { type: "sine", freq: 3951, decay: 0.45, gain: 0.2, attack: 0.002 });
        this._tone(end, { type: "sine", freq: 5274, decay: 0.2, gain: 0.09, attack: 0.001 });

        return true;

    }

    // --------------------------------------------------------
    // The recorded takes
    // --------------------------------------------------------

    /**
     * Fetches and decodes the sprite, once. Needs the audio context,
     * so it does nothing before unlock(). Resolves to true when the
     * takes are ready, false when they cannot be had - and then the
     * synthesised sounds simply carry on.
     */
    /**
     * Fetches and decodes the coin recording, once (twice at most
     * if it will not come). Until it is ready, and wherever it
     * cannot be had, coins() falls back to its synthesised clinks.
     */
    loadCoins() {

        if (this.coinBuffer) {
            return Promise.resolve(true);
        }

        if (this._coinsLoading) {
            return this._coinsLoading;
        }

        if (!this.coinsUrl || !this.fetchImpl || !this.ctx ||
            typeof this.ctx.decodeAudioData !== "function" ||
            this._coinsAttempts >= 2) {
            return Promise.resolve(false);
        }

        this._coinsAttempts += 1;

        const ctx = this.ctx;
        let request;

        try {
            request = Promise.resolve(this.fetchImpl(this.coinsUrl));
        } catch (error) {
            request = Promise.reject(error);
        }

        this._coinsLoading = request
            .then((response) => {
                if (!response || response.ok === false) {
                    throw new Error("coins not found");
                }
                return response.arrayBuffer();
            })
            .then((bytes) => new Promise((resolve, reject) => {
                const p = ctx.decodeAudioData(bytes, resolve, reject);
                if (p && typeof p.then === "function") {
                    p.then(resolve, reject);
                }
            }))
            .then((buffer) => {
                this.coinBuffer = buffer;
                return true;
            })
            .catch(() => {
                this._coinsLoading = null;
                this.coinBuffer = null;
                return false;
            });

        return this._coinsLoading;

    }

    loadSprite() {

        if (this.sprite) {
            return Promise.resolve(true);
        }

        if (this._spriteLoading) {
            return this._spriteLoading;
        }

        // Every tap calls unlock(), so a file that will not come is
        // asked for twice at most, not on every tap.
        if (!this.spriteUrl || !this.fetchImpl || !this.ctx ||
            typeof this.ctx.decodeAudioData !== "function" ||
            this._spriteAttempts >= 2) {
            return Promise.resolve(false);
        }

        this._spriteAttempts += 1;

        const ctx = this.ctx;

        // Asked for now, not on a later tick, so the request leaves
        // with the tap that allowed it.
        let request;

        try {
            request = Promise.resolve(this.fetchImpl(this.spriteUrl));
        } catch (error) {
            request = Promise.reject(error);
        }

        this._spriteLoading = request
            .then((response) => {
                if (!response || response.ok === false) {
                    throw new Error("sprite not found");
                }
                return response.arrayBuffer();
            })
            .then((bytes) => new Promise((resolve, reject) => {
                // Both forms: Safari's older decodeAudioData only
                // takes callbacks and returns nothing.
                const p = ctx.decodeAudioData(bytes, resolve, reject);
                if (p && typeof p.then === "function") {
                    p.then(resolve, reject);
                }
            }))
            .then((buffer) => {
                this.sprite = { buffer, shift: this._alignSprite(buffer) };
                return true;
            })
            .catch(() => {
                // Offline, blocked, or undecodable: synthesis it is.
                this._spriteLoading = null;
                this.sprite = null;
                return false;
            });

        return this._spriteLoading;

    }

    /**
     * How far the decoder moved the takes. An MP3 decoder may or may
     * not trim the encoder's priming samples, which shifts every take
     * by the same few milliseconds; this finds that shift from the
     * takes' own first hits, so a click is never clipped or late.
     */
    _alignSprite(buffer) {

        const data = buffer && typeof buffer.getChannelData === "function"
            ? buffer.getChannelData(0)
            : null;
        const rate = buffer && buffer.sampleRate;

        if (!data || !(rate > 0)) {
            return 0;
        }

        const shifts = [];

        for (const [kind, takes] of Object.entries(TABLE_SPRITE_CLIPS)) {
            if (kind === "roll") {
                continue;               // it swells: there is no hit to find
            }
            for (const [start] of takes) {
                const from = Math.max(0, Math.floor((start - ALIGN_SEARCH) * rate));
                const to = Math.min(data.length, Math.floor((start + ALIGN_SEARCH) * rate));
                for (let i = from; i < to; i += 1) {
                    if (Math.abs(data[i]) > 0.05) {
                        // Each take starts 3 ms before its hit.
                        shifts.push(i / rate - 0.003 - start);
                        break;
                    }
                }
            }
        }

        if (shifts.length === 0) {
            return 0;
        }

        shifts.sort((a, b) => a - b);

        return shifts[Math.floor(shifts.length / 2)];

    }

    /** stop(), where the browser allows it: start()'s length ends it otherwise. */
    _stopAt(src, at) {
        try {
            src.stop(at);
        } catch {
            // the length given to start() ends it
        }
    }

    /**
     * The takes of `kind` to choose from: the recorded ones, or, until
     * they are there (or if they never come), ones made here from what
     * the recordings measure (madeSounds.js). { buffer, offset, duration }
     */
    _takesOf(kind) {

        const takes = TABLE_SPRITE_CLIPS[kind];

        if (this.sprite && takes && takes.length > 0) {
            const { buffer, shift } = this.sprite;
            return takes.map(([start, duration]) => ({
                buffer, offset: Math.max(0, start + shift), duration
            }));
        }

        if (!MADE[kind]) {
            return null;
        }

        if (!this._madeTakes.has(kind)) {
            const rate = this.ctx.sampleRate || 44100;
            this._madeTakes.set(kind, MADE[kind].map((make) => {
                const data = make(rate, this.random);
                const buffer = this.ctx.createBuffer(1, data.length, rate);
                buffer.getChannelData(0).set(data);
                return { buffer, offset: 0, duration: data.length / rate };
            }));
        }

        return this._madeTakes.get(kind);

    }

    /** One of the takes of `kind`, never the same one twice running. */
    _pick(kind) {

        const takes = this._takesOf(kind);

        if (!takes || takes.length === 0) {
            return null;
        }

        let index = Math.floor(this.random() * takes.length) % takes.length;

        if (takes.length > 1 && index === this._lastTake[kind]) {
            index = (index + 1) % takes.length;
        }

        this._lastTake[kind] = index;

        return takes[index];

    }

    /**
     * Plays one take of `kind` at time `t`. Returns false when there
     * is none, or the browser refuses.
     *
     * @param {string} kind
     * @param {number} t
     * @param {number} gain - 0..1
     * @param {number} spread - how far the playback speed may wander
     *   (0.05 = 5%), so the same take never sounds quite the same
     * @param {object} [how]
     * @param {object} [how.at]   - {x, z} on the table
     * @param {number} [how.top]  - Hz; what is above it is taken out
     * @param {number} [how.pace] - playback speed around which it wanders
     * @param {number} [how.rest] - the level after the first knock, for
     *   a take whose knock and rest are not equally loud (pocket)
     */
    _take(kind, t, gain, spread, { at = null, top = 0, pace = 1, rest = null } = {}) {

        try {

            const take = this._pick(kind);

            if (!take) {
                return false;
            }

            const { buffer, offset, duration } = take;
            const source = this.ctx.createBufferSource();
            source.buffer = buffer;

            if (source.playbackRate) {
                source.playbackRate.value = pace * (1 + (this.random() * 2 - 1) * spread);
            }

            const level = this.ctx.createGain();
            level.gain.value = Math.max(0, Math.min(1, gain));

            if (rest !== null && typeof level.gain.setTargetAtTime === "function") {
                level.gain.setValueAtTime(level.gain.value, t);
                level.gain.setTargetAtTime(rest, t + 0.09, 0.03);
            }

            // Above 15 kHz there is nothing to take out.
            if (top > 0 && top < 15000) {
                const tone = this.ctx.createBiquadFilter();
                tone.type = "lowpass";
                tone.frequency.value = top;
                tone.Q.value = 0.5;
                source.connect(tone);
                tone.connect(level);
            } else {
                source.connect(level);
            }

            level.connect(this._place(at));

            source.start(t, offset, duration);

            return true;

        } catch {
            return false;
        }

    }

    /** The start time for a new sound, or null when it should not play. */
    _start() {

        if (this.muted) {
            return null;
        }

        // Step459A (Sir: ball sound none): never stay silent
        // forever because no gesture reached the engine after
        // it was created (lobby taps happen before the engine
        // loads) or the context was suspended again. A sound
        // attempt creates/resumes the context; with sticky
        // user activation the resume takes, and the next
        // impact is heard instead of every impact being lost.
        if (!this.ctx) {
            this.unlock();
        }
        if (!this.ctx || this.ctx.state !== "running") {
            if (this.ctx && this.ctx.state !== "closed" &&
                typeof this.ctx.resume === "function") {
                const resumed = this.ctx.resume();
                if (resumed && typeof resumed.catch === "function") {
                    resumed.catch(() => {});
                }
            }
            return null;
        }

        const now = this.ctx.currentTime;

        this._starts = this._starts.filter((s) => now - s < VOICE_WINDOW);

        if (this._starts.length >= MAX_VOICES) {
            return null;
        }

        this._starts.push(now);

        return now + 0.005;

    }

    _envelope(t, attack, decay, peak) {

        const env = this.ctx.createGain();

        env.gain.setValueAtTime(0.0001, t);
        env.gain.linearRampToValueAtTime(Math.max(0.0002, peak), t + attack);
        env.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);

        env.connect(this.master);

        return env;

    }

    _tone(t, { type = "sine", freq, freqEnd = null, decay, gain, attack = 0.001 }) {

        const osc = this.ctx.createOscillator();

        osc.type = type;
        osc.frequency.setValueAtTime(freq, t);

        if (freqEnd) {
            osc.frequency.exponentialRampToValueAtTime(freqEnd, t + attack + decay);
        }

        osc.connect(this._envelope(t, attack, decay, gain));
        osc.start(t);
        osc.stop(t + attack + decay + 0.02);

    }

    /** Half a second of white noise, made once. */
    _noiseBuffer() {

        if (!this._noise) {
            const length = Math.floor(this.ctx.sampleRate * 0.5);
            this._noise = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
            const data = this._noise.getChannelData(0);
            for (let i = 0; i < length; i += 1) {
                data[i] = this.random() * 2 - 1;
            }
        }

        return this._noise;

    }


    _noiseHit(t, { type, freq, q, decay, gain }) {

        const src = this.ctx.createBufferSource();
        src.buffer = this._noiseBuffer();

        const filter = this.ctx.createBiquadFilter();
        filter.type = type;
        filter.frequency.value = freq;
        filter.Q.value = q;

        src.connect(filter);
        filter.connect(this._envelope(t, 0.001, decay, gain));

        // a different slice of the noise each time
        src.start(t, this.random() * 0.4, decay + 0.03);

    }

}
