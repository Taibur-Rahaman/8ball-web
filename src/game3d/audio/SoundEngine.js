// ============================================================
// SOUND ENGINE (2026-12-07)
// ============================================================
//
// Every game sound plays here, through the Web Audio API: the cue
// strike, ball on ball, ball on cushion, the drop into a pocket, a
// soft click for every button in the menus, and a short chime at
// the end of a game. The table sounds are public-domain recordings
// (see RECORDED, WOODEN SOUNDS below); each also has a synthesised
// version, which plays until the recordings have loaded. Nothing is
// copied from another game.
//
// ---- HOW IT BEHAVES ----
//   - Silent until the player touches the page: browsers refuse to
//     start audio before a user gesture, so unlock() runs on the
//     player's taps and keys (listenForGestures) and does nothing
//     before that. On an iPhone only a finished tap counts - see
//     listenForGestures - and the sound is asked to play like a
//     video, so the ringer switch does not silence it (unlock).
//   - Loudness follows impact speed, so a gentle kiss is quiet and
//     a break is loud. A small compressor keeps a break from
//     clipping when ten balls collide in the same instant.
//   - Mute is remembered on this device (localStorage, wrapped: a
//     private window simply forgets it).
//   - Never throws: a browser without Web Audio plays nothing.
//
// It plays sounds and nothing else. It reads no game state and the
// game never waits on it.
//
// ---- RECORDED, WOODEN SOUNDS (2026-12-07, later) ----
//
// The owner asked for realistic wooden sounds: the synthesised
// tones read as electronic. So the cue strike, ball on ball, the
// cushion, the pocket and the button tick are now real recordings -
// public-domain (CC0 1.0) takes from Freesound, cut into one small
// sprite (public/sounds/, about 180 KB). TABLE_SPRITE_CLIPS says
// where each take sits; public/sounds/CREDITS.txt names every
// source recording. Since the owner asked for a real rolling sound
// in the rack, the sprite also holds a loop of a ball rolling on
// wood (TABLE_SPRITE_LOOPS), played for the rack's roll and the run
// under the table.
//
//   - It loads once, after the first tap (unlock), so nothing is
//     downloaded before the player touches the page.
//   - Until it has loaded, or wherever it cannot (offline, a decode
//     error, no fetch), the synthesised sounds below play instead.
//     The game is never silent because of the network.
//   - Each sound picks one of several takes, never the same one
//     twice running, at a slightly different speed, so a break is
//     not one sample repeated ten times.
//   - A soft touch between balls plays a soft take, not a quiet copy
//     of a hard one.
//   - The end-of-game chime is synthesised as a marimba, a bar of
//     wood, instead of a sine bell.
//
// The audio file is fetched; it is never trusted for anything but
// sound, and a failure is swallowed.

const STORAGE_KEY = "arena.sound";

/**
 * Where each take sits in the sprite: [start, duration] in seconds.
 * Built by the sound tooling from the CC0 recordings listed in
 * public/sounds/CREDITS.txt; each take begins 3 ms before its hit.
 */
export const TABLE_SPRITE_CLIPS = Object.freeze({
    strike: Object.freeze([[0.05, 0.28], [0.53, 0.28], [1.01, 0.28], [1.49, 0.28], [1.97, 0.28]]),
    clack: Object.freeze([[2.45, 0.12], [2.77, 0.12], [3.09, 0.12], [3.41, 0.12], [3.73, 0.12]]),
    kiss: Object.freeze([[4.05, 0.12], [4.37, 0.12]]),
    cushion: Object.freeze([[4.69, 0.2], [5.09, 0.2]]),
    pocket: Object.freeze([[5.49, 0.7], [6.39, 0.92], [7.51, 0.85]]),
    tap: Object.freeze([[8.56, 0.08]])
});

/**
 * Loops in the sprite: [start, duration] in seconds, played over and
 * over for as long as a sound needs (2026-12-07). Not takes - they
 * are not hits - so _alignSprite does not look for a hit in them.
 *
 *   roll   a ball rolling on wood, a seamless 2.2 s loop cut from
 *          "Golfballs rolling on Wooden Surface" (CC0, see
 *          public/sounds/CREDITS.txt), levelled so it does not swell
 *          each time round. The rack's roll and the run under the
 *          table after a drop are both this recording.
 */
export const TABLE_SPRITE_LOOPS = Object.freeze({
    roll: Object.freeze([8.84, 2.2])
});

/**
 * The sprite the browser build serves (public/sounds/). v2 is v1 with
 * the rolling loop added after its last take: every take is where it
 * was. A new name, so no cache serves the old file in its place.
 */
export const TABLE_SPRITE_URL = "/sounds/table-sounds-v2.mp3";

/**
 * Coins poured from a jar (2026-12-08): a real recording, for the
 * coin shower on the result card. Its own small file, so the table
 * sprite and every offset in it stay as they are. See CREDITS.txt.
 */
export const COINS_URL = "/sounds/coins-v1.mp3";

/** Seconds from the shower starting to the first coins landing. */
export const COINS_LEAD = 0.85;

/** Below this loudness a ball-on-ball touch plays a soft take. */
const KISS_BELOW = 0.3;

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
 * How long a potted ball is heard running away under the table after
 * it drops, in seconds (2026-12-07). The table does not show this
 * roll: the ball is out of sight within PocketController's DROP.
 * 1.5 until the rack (balls/BallReturn.js) came the same day: the
 * ball now comes out into the rack 0.35 to 0.85 s after the drop
 * and its own roll there (rackRoll) takes over, so the run under
 * the table only has to reach it.
 */
export const ROLL_AWAY_SECONDS = 0.8;

/**
 * The recorded roll's loudness: in the rack (at full pace), and under
 * the table after a drop (times the drop's own loudness). Set by ear
 * against the recorded drops: the rack's roll sits about 8 dB under
 * a drop, the run under the table a little under that, muffled.
 */
const ROLL_LEVEL = 0.17;
const UNDER_LEVEL = 0.13;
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
    return Math.max(0.05, Math.pow(clamp01(s / full), 0.85));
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
        this._noise = null;
        this._starts = [];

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
    // The sounds
    // --------------------------------------------------------

    /** The cue tip meeting the cue ball. `power` 0..1. */
    strike(power) {

        const g = 0.25 + 0.75 * clamp01(power);
        const t = this._start();

        if (t === null) {
            return false;
        }

        if (this._take("strike", t, 0.3 + 0.7 * clamp01(power), 0.04)) {
            return true;
        }

        this._noiseHit(t, { type: "bandpass", freq: 1700, q: 0.9, decay: 0.035, gain: 0.9 * g });
        this._tone(t, { type: "sine", freq: 760, decay: 0.05, gain: 0.35 * g });
        this._tone(t, { type: "triangle", freq: 2900, decay: 0.012, gain: 0.15 * g });

        return true;

    }

    /** Ball on ball: the bright clack. `speed` in units/s. */
    clack(speed) {

        const g = loudness(speed);
        const t = g > 0 ? this._start() : null;

        if (t === null) {
            return false;
        }

        // A soft touch is a soft take, played a little up so it is
        // still heard; a hard hit is a hard take at its own level.
        if (g < KISS_BELOW
            ? this._take("kiss", t, Math.min(1, g * 2.2), 0.05)
            : this._take("clack", t, g, 0.05)) {
            return true;
        }

        const v = 0.95 + 0.1 * this.random();

        this._noiseHit(t, { type: "bandpass", freq: 3400 * v, q: 1.3, decay: 0.022, gain: 0.8 * g });
        this._tone(t, { type: "sine", freq: 2350 * v, decay: 0.055, gain: 0.45 * g });
        this._tone(t, { type: "sine", freq: 4150 * v, decay: 0.03, gain: 0.25 * g });

        return true;

    }

    /** Ball on cushion: a dull thump. */
    cushion(speed) {

        const g = loudness(speed) * 0.8;
        const t = g > 0 ? this._start() : null;

        if (t === null) {
            return false;
        }

        if (this._take("cushion", t, Math.min(1, g * 1.25), 0.08)) {
            return true;
        }

        this._noiseHit(t, { type: "lowpass", freq: 850, q: 0.7, decay: 0.09, gain: 0.7 * g });
        this._tone(t, { type: "sine", freq: 125, freqEnd: 90, decay: 0.12, gain: 0.55 * g });

        return true;

    }

    /** A ball dropping into a pocket and knocking into the tray. */
    pocket(speed = 10) {

        const g = 0.45 + 0.55 * loudness(speed);
        const t = this._start();

        if (t === null) {
            return false;
        }

        // The ball running away under the table after it drops:
        // the recorded roll, muffled by the table, slowing and fading
        // (or a low rumble until the recordings load). Started first,
        // so the drop itself is the last sound this call makes.
        if (!this._underRun(t + 0.28, g)) {
            this._rollAway(t + 0.28, 0.16 * g);
        }

        if (this._take("pocket", t, 0.55 + 0.45 * loudness(speed), 0.03)) {
            return true;
        }

        this._tone(t, { type: "sine", freq: 230, freqEnd: 85, decay: 0.22, gain: 0.55 * g });
        this._noiseHit(t, { type: "lowpass", freq: 520, q: 0.8, decay: 0.26, gain: 0.5 * g });
        // the knock as it lands, a beat later
        this._tone(t + 0.13, { type: "sine", freq: 165, freqEnd: 120, decay: 0.09, gain: 0.35 * g });
        this._noiseHit(t + 0.13, { type: "bandpass", freq: 900, q: 1.1, decay: 0.05, gain: 0.25 * g });

        return true;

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
     * A ball rolling along the rack: a real ball rolling on wood,
     * the recorded loop (TABLE_SPRITE_LOOPS.roll) played as long as
     * the trip, a little slower and darker as the ball slows. Until
     * the recordings load, a synthesised rumble stands in. Runs
     * `seconds` unless rackEnd(id) stops it first.
     *
     * @param {number} seconds - how long the trip should take
     * @param {number} speed - units/s as it comes out
     * @param {number} [id] - the rack's name for this roll
     */
    rackRoll(seconds, speed, id) {

        const t = this._start();

        if (t === null) {
            return false;
        }

        const length = Math.max(0.08, Math.min(4, Number(seconds) || 0));
        const pace = Math.max(0.3, Math.min(4, Number(speed) || 0));

        if (this._rackRollRecorded(t, length, pace, id)) {
            return true;
        }

        // Until the recordings load, synthesised: well under a pocket
        // drop, about the level of the rumble in the recorded drops,
        // where a ball runs on inside a table.
        const level = 0.05 + 0.06 * clamp01(pace / 3);

        const src = this.ctx.createBufferSource();
        src.buffer = this._noiseBuffer();
        src.loop = true;

        // The channel's hollow, woody body...
        const body = this.ctx.createBiquadFilter();
        body.type = "bandpass";
        body.frequency.value = 230;
        body.Q.value = 2.5;

        // ...and the roll itself, through two low-passes so its top
        // falls away steeply (a rolling ball is a low sound - the
        // recorded rumble sits around 400 to 900 Hz), closing down
        // as the ball slows.
        const roll = this.ctx.createBiquadFilter();
        roll.type = "lowpass";
        roll.frequency.setValueAtTime(380 + 100 * pace, t);
        roll.frequency.exponentialRampToValueAtTime(260 + 60 * pace, t + length);
        roll.Q.value = 0.7;

        const darker = this.ctx.createBiquadFilter();
        darker.type = "lowpass";
        darker.frequency.setValueAtTime(380 + 100 * pace, t);
        darker.frequency.exponentialRampToValueAtTime(260 + 60 * pace, t + length);
        darker.Q.value = 0.7;

        const bodyLevel = this.ctx.createGain();
        bodyLevel.gain.value = 1.3;
        const rollLevel = this.ctx.createGain();
        rollLevel.gain.value = 1;

        // The flutter: about once per turn of the ball.
        const flutter = this.ctx.createGain();
        flutter.gain.value = 1;
        const lfo = this.ctx.createOscillator();
        lfo.type = "sine";
        lfo.frequency.setValueAtTime(Math.min(6, pace * 1.1), t);
        lfo.frequency.linearRampToValueAtTime(Math.max(1, pace * 0.7), t + length);
        const depth = this.ctx.createGain();
        depth.gain.value = 0.22;

        const env = this.ctx.createGain();
        env.gain.setValueAtTime(0.0001, t);
        env.gain.linearRampToValueAtTime(level, t + 0.05);
        env.gain.linearRampToValueAtTime(level * 0.75, t + length);
        env.gain.linearRampToValueAtTime(0.0001, t + length + 0.08);

        src.connect(body);
        body.connect(bodyLevel);
        bodyLevel.connect(flutter);
        src.connect(roll);
        roll.connect(darker);
        darker.connect(rollLevel);
        rollLevel.connect(flutter);
        lfo.connect(depth);
        depth.connect(flutter.gain);
        flutter.connect(env);
        env.connect(this.master);

        src.start(t, this.random() * 0.4);
        src.stop(t + length + 0.12);
        lfo.start(t);
        lfo.stop(t + length + 0.12);

        if (id !== undefined && id !== null) {
            this._rolls.set(id, { env, src, lfo });
        }

        return true;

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
            if (roll.lfo) {
                roll.lfo.stop(now + 0.08);
            }
        } catch {
            // Already stopped: nothing to fade.
        }

        return true;

    }

    /**
     * The ball landing: a soft ball-on-ball knock against the ball
     * before it, or a dull thump against the rack's far end.
     *
     * @param {number} speed - units/s as it lands
     * @param {boolean} onBall
     */
    rackClick(speed, onBall) {

        // As loud as a soft ball-on-ball touch at the same speed on
        // the table (see clack), which stands clear of the roll it ends.
        const g = Math.min(1, Math.max(0.18, loudness(speed) * 2.2));
        const t = this._start();

        if (t === null) {
            return false;
        }

        if (onBall
            ? this._take("kiss", t, g, 0.06)
            : this._take("cushion", t, g * 0.9, 0.08)) {
            return true;
        }

        if (onBall) {
            this._noiseHit(t, { type: "bandpass", freq: 3200, q: 1.3, decay: 0.02, gain: 0.5 * g });
            this._tone(t, { type: "sine", freq: 2200, decay: 0.05, gain: 0.3 * g });
        } else {
            this._noiseHit(t, { type: "lowpass", freq: 700, q: 0.7, decay: 0.07, gain: 0.6 * g });
            this._tone(t, { type: "sine", freq: 140, freqEnd: 100, decay: 0.1, gain: 0.4 * g });
        }

        return true;

    }

    /** A button press anywhere in the menus: short and soft. */
    tap() {

        const t = this._start();

        if (t === null) {
            return false;
        }

        if (this._take("tap", t, 0.3, 0.02)) {
            return true;
        }

        this._tone(t, { type: "sine", freq: 1350, freqEnd: 900, decay: 0.035, gain: 0.22 });
        this._noiseHit(t, { type: "highpass", freq: 2500, q: 0.7, decay: 0.012, gain: 0.08 });

        return true;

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

        for (const takes of Object.values(TABLE_SPRITE_CLIPS)) {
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

    /**
     * A looping source over one of the sprite's loops, not started:
     * { src, offset } with `offset` a random point in the loop to
     * start from, so two rolls never begin alike. Null when the
     * sprite is not ready.
     */
    _loop(kind, rate = 1) {

        const loop = TABLE_SPRITE_LOOPS[kind];

        if (!this.sprite || !loop) {
            return null;
        }

        try {

            const [start, duration] = loop;
            const from = Math.max(0, start + this.sprite.shift);

            const src = this.ctx.createBufferSource();
            src.buffer = this.sprite.buffer;
            src.loop = true;
            src.loopStart = from;
            src.loopEnd = from + duration;

            if (src.playbackRate) {
                src.playbackRate.value = rate;
            }

            return { src, offset: from + this.random() * duration * 0.8 };

        } catch {
            return null;
        }

    }

    /**
     * The rack's roll on the recording (see rackRoll). The golf balls
     * in it are lighter than a pool ball, so the loop plays a touch
     * slow and low, and slower and duller still as the ball runs out
     * of pace. About 8 dB under a pocket drop. False when the
     * recordings are not loaded, or anything refuses: then the
     * synthesised roll plays.
     */
    _rackRollRecorded(t, length, pace, id) {

        const rate = 0.84 + 0.06 * clamp01(pace / 3);
        const recorded = this._loop("roll", rate);

        if (!recorded) {
            return false;
        }

        try {

            const { src } = recorded;

            if (src.playbackRate && typeof src.playbackRate.setValueAtTime === "function") {
                src.playbackRate.setValueAtTime(rate, t);
                src.playbackRate.linearRampToValueAtTime(rate * 0.9, t + length);
            }

            const tone = this.ctx.createBiquadFilter();
            tone.type = "lowpass";
            tone.frequency.setValueAtTime(2600, t);
            tone.frequency.exponentialRampToValueAtTime(1500, t + length);
            tone.Q.value = 0.6;

            const level = ROLL_LEVEL * (0.7 + 0.3 * clamp01(pace / 3));
            const env = this.ctx.createGain();
            env.gain.setValueAtTime(0.0001, t);
            env.gain.linearRampToValueAtTime(level, t + 0.04);
            env.gain.linearRampToValueAtTime(level * 0.7, t + length);
            env.gain.linearRampToValueAtTime(0.0001, t + length + 0.08);

            src.connect(tone);
            tone.connect(env);
            env.connect(this.master);

            // The length given to start() is a backstop: at these
            // speeds it outlasts the trip, so stop() ends the roll -
            // and a loop can never run on if stop() is refused.
            src.start(t, recorded.offset, length + 0.5);
            this._stopAt(src, t + length + 0.12);

            if (id !== undefined && id !== null) {
                this._rolls.set(id, { env, src, lfo: null });
            }

            return true;

        } catch {
            return false;
        }

    }

    /**
     * The ball running away under the table after a drop, on the
     * recorded roll: muffled by the table, slow, fading out over
     * ROLL_AWAY_SECONDS as it reaches the rack. False when the
     * recordings are not loaded.
     */
    _underRun(t, g) {

        const recorded = this._loop("roll", 0.74);

        if (!recorded) {
            return false;
        }

        try {

            const muffle = this.ctx.createBiquadFilter();
            muffle.type = "lowpass";
            muffle.frequency.value = 520;
            muffle.Q.value = 0.7;

            const env = this.ctx.createGain();
            const level = UNDER_LEVEL * g;
            env.gain.setValueAtTime(0.0001, t);
            env.gain.linearRampToValueAtTime(level, t + 0.1);
            env.gain.linearRampToValueAtTime(level * 0.6, t + ROLL_AWAY_SECONDS * 0.7);
            env.gain.linearRampToValueAtTime(0.0001, t + ROLL_AWAY_SECONDS);

            recorded.src.connect(muffle);
            muffle.connect(env);
            env.connect(this.master);

            recorded.src.start(t, recorded.offset, ROLL_AWAY_SECONDS + 0.05);
            this._stopAt(recorded.src, t + ROLL_AWAY_SECONDS + 0.05);

            return true;

        } catch {
            return false;
        }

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
     * Plays one take of `kind` at time `t`. Returns false when the
     * sprite is not ready, so the caller falls back to synthesis.
     * `spread` is how far the playback speed may wander (0.05 = 5%).
     */
    _take(kind, t, gain, spread) {

        const takes = TABLE_SPRITE_CLIPS[kind];

        if (!this.sprite || !takes || takes.length === 0) {
            return false;
        }

        try {

            let index = Math.floor(this.random() * takes.length) % takes.length;

            // Never the same take twice running.
            if (takes.length > 1 && index === this._lastTake[kind]) {
                index = (index + 1) % takes.length;
            }

            this._lastTake[kind] = index;

            const [start, duration] = takes[index];
            const offset = Math.max(0, start + this.sprite.shift);

            const source = this.ctx.createBufferSource();
            source.buffer = this.sprite.buffer;

            if (source.playbackRate) {
                source.playbackRate.value = 1 + (this.random() * 2 - 1) * spread;
            }

            const level = this.ctx.createGain();
            level.gain.value = Math.max(0, Math.min(1, gain));

            source.connect(level);
            level.connect(this.master);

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

    /**
     * A ball rolling away round a pocket (2026-12-07): looped noise
     * through a low-pass that closes as it slows, swelling in and
     * fading out over ROLL_AWAY_SECONDS.
     */
    _rollAway(t, gain) {

        const src = this.ctx.createBufferSource();
        src.buffer = this._noiseBuffer();
        src.loop = true;

        const filter = this.ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.setValueAtTime(380, t);
        filter.frequency.exponentialRampToValueAtTime(140, t + ROLL_AWAY_SECONDS);
        filter.Q.value = 0.8;

        src.connect(filter);
        filter.connect(this._envelope(t, 0.12, ROLL_AWAY_SECONDS - 0.12, gain));

        src.start(t, this.random() * 0.4, ROLL_AWAY_SECONDS + 0.05);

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
