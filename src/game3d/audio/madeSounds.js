// ============================================================
// TABLE SOUNDS MADE FROM NUMBERS (2027-01-01)
// ============================================================
//
// What plays until the recordings have loaded, and wherever they
// cannot be had. It used to be tones and bursts of noise, and it read
// as electronic - for some days it was all the live game had, because
// the recordings were missing from the repository.
//
// These follow what the recordings measure. Two balls meeting is not
// a ringing note at all: it is one push of air, a wave and a half long
// at about 2300 Hz, over in less than a thousandth of a second. A
// second, weaker one comes back from the slate six thousandths later,
// and the rest is the room, dying away over a quarter of a second.
// The cue is the same push three times as slow. A cushion is soft
// rubber on wood: a few low waves that stop almost at once. A ball in
// a pocket is a row of knocks that come closer and closer together.
//
// Pure: a list of numbers in, a list of numbers out. Each kind is
// made once per visit and kept (SoundEngine._made).

const TAU = Math.PI * 2;

/** One push of air: `waves` waves at `pitch`, swelling and gone. */
function push(out, rate, at, pitch, level, waves = 1.6) {

    const first = Math.round(at * rate);
    const n = Math.max(2, Math.round((waves / pitch) * rate));

    for (let i = 0; i < n && first + i < out.length; i += 1) {
        const k = i / n;
        out[first + i] += level * Math.sin(TAU * waves * k) * (0.5 - 0.5 * Math.cos(TAU * k));
    }

}

/** Wood or a wall answering: a low note that is gone after `seconds`. */
function ring(out, rate, at, pitch, level, seconds, swell = 0.0008) {

    const first = Math.round(at * rate);
    const n = Math.round(seconds * 5 * rate);

    for (let i = 0; i < n && first + i < out.length; i += 1) {
        const t = i / rate;
        out[first + i] += level * Math.min(1, t / swell) * Math.exp(-t / seconds) * Math.sin(TAU * pitch * t);
    }

}

/** The room: noise between two pitches, 60 dB down after `seconds`. */
function room(out, rate, at, low, high, level, seconds, random) {

    const first = Math.round(at * rate);
    const a = 1 - Math.exp(-TAU * high / rate);
    const b = 1 - Math.exp(-TAU * low / rate);
    const fall = Math.pow(0.001, 1 / (seconds * rate));
    let l1 = 0;
    let l2 = 0;
    let l3 = 0;
    let g = level * 2.4;

    for (let i = first; i < out.length; i += 1) {
        // Two soft edges on the high side, one on the low side.
        l1 += a * (random() * 2 - 1 - l1);
        l2 += a * (l1 - l2);
        l3 += b * (l2 - l3);
        out[i] += g * (l2 - l3);
        g *= fall;
    }

}

/** No click at the end, and the loudest point at `peak`. */
function finish(out, peak) {

    const n = out.length;
    const tail = Math.round(n * 0.4);
    let top = 0;

    for (let i = 0; i < tail; i += 1) {
        out[n - tail + i] *= 0.5 + 0.5 * Math.cos(Math.PI * i / tail);
    }

    for (let i = 0; i < n; i += 1) {
        top = Math.max(top, Math.abs(out[i]));
    }

    const k = top > 0 ? peak / top : 0;

    for (let i = 0; i < n; i += 1) {
        // The very top is rounded off, as a microphone does, so the
        // rest of the sound is not lost under one thin spike.
        const v = out[i] * k * 1.9;
        out[i] = Math.abs(v) < 0.6 ? v : Math.sign(v) * (0.6 + 0.4 * Math.tanh((Math.abs(v) - 0.6) / 0.4));
    }

    return out;

}

/** Ball on ball, at a pitch: a harder hit is over sooner, so higher. */
const balls = (pitch, wet, seconds) => (rate, random) => {
    const out = new Float32Array(Math.round(seconds * rate));
    push(out, rate, 0, pitch, 1);
    push(out, rate, 0.0016, pitch * 1.15, 0.16, 2.4);
    push(out, rate, 0.0065, pitch * 0.96, 0.2);
    ring(out, rate, 0.0002, 190, 0.02, 0.02);
    room(out, rate, 0.003, pitch * 0.5, pitch * 1.3, wet, 0.5, random);
    return finish(out, 0.95);
};

const cue = (pitch, wet, seconds) => (rate, random) => {
    const out = new Float32Array(Math.round(seconds * rate));
    push(out, rate, 0, pitch, 1, 1.5);
    ring(out, rate, 0.0008, pitch * 1.35, 0.16, 0.007);
    ring(out, rate, 0.0008, 360, 0.16, 0.012);
    push(out, rate, 0.0075, pitch * 1.2, 0.16);
    room(out, rate, 0.002, 280, 1500, wet, 0.42, random);
    return finish(out, 0.95);
};

const rubber = (body) => (rate, random) => {
    const out = new Float32Array(Math.round(0.28 * rate));
    ring(out, rate, 0, body, 0.75, 0.016, 0.003);
    ring(out, rate, 0, body * 1.9, 0.7, 0.013, 0.002);
    ring(out, rate, 0, body * 3.1, 0.6, 0.009, 0.0012);
    room(out, rate, 0.002, 140, 950, 0.16, 0.34, random);
    return finish(out, 0.9);
};

/** A ball in a pocket: the knock, then smaller ones ever sooner. */
const drop = (rate, random) => {
    const out = new Float32Array(Math.round(0.78 * rate));
    let at = 0;
    let gap = 0.19;
    let level = 1;
    for (let k = 0; k < 8; k += 1) {
        ring(out, rate, at, 190 + 14 * random(), 0.55 * level, 0.02, 0.001);
        ring(out, rate, at, 430 + 40 * random(), 0.5 * level, 0.011, 0.0006);
        ring(out, rate, at, 960 + 80 * random(), 0.34 * level, 0.006, 0.0004);
        push(out, rate, at, 2100, 0.3 * level);
        room(out, rate, at, 160, 1300, 0.07 * level, 0.22, random);
        at += gap;
        gap *= 0.64;
        level *= k === 0 ? 0.7 : 0.62;
    }
    return finish(out, 0.95);
};

/**
 * The notes of the wire rack with a ball on it: [Hz, level, seconds to
 * a third]. Low ones from the frame, high ones from the wires.
 */
const RACK_NOTES = Object.freeze([
    [156, 0.1, 0.006], [231, 0.18, 0.006], [344, 0.42, 0.006], [497, 0.8, 0.006],
    [641, 0.85, 0.0058], [812, 0.7, 0.0055], [1063, 0.6, 0.005], [1352, 0.5, 0.0045],
    [1893, 0.42, 0.005], [2180, 0.42, 0.0045], [2521, 0.3, 0.004], [3270, 0.22, 0.003],
    [4035, 0.14, 0.0025]
]);

/**
 * When a ball passes a link of the rack: seconds from its start
 * (balls/RackUnderTable.js). The recorded trips have them too, so a
 * rack of another shape or pace needs new ones.
 */
export const RACK_LINKS = Object.freeze([0.448, 0.77, 1.121, 1.508, 1.945, 2.46, 3.106]);

/**
 * A ball on its way along the wire rack, the whole of it: four seconds,
 * slowing as the ball on the screen slows (balls/BallReturn.js).
 *
 * A roll is no hiss. It is thousands of tiny bumps, hardly two alike,
 * each of which the rack answers with its own notes, and now and then
 * a harder one over a link. The unevenness is what is heard as rolling.
 */
const trip = (full, random) => {

    const seconds = 3.98;

    // There is nothing in it above 6 kHz: half the work does.
    const rate = full / 2;
    const n = Math.round(seconds * rate);
    const out = new Float32Array(n);
    const notes = RACK_NOTES.map(([pitch, level, third]) => {
        const r = Math.exp(-1 / (third * rate));
        return { a: 2 * r * Math.cos(TAU * pitch / rate), b: -r * r, g: level * (1 - r) * 2, y1: 0, y2: 0 };
    });
    const links = RACK_LINKS.map((at) => Math.round(at * rate));
    const calm = 1 - Math.exp(-TAU * 7 / rate);     // how fast the going gets rougher or smoother
    const slow = 1 - Math.exp(-TAU * 1.6 / rate);
    const soft = 1 - Math.exp(-TAU * 2600 / rate);
    let rough = 0;
    let swell = 0;
    let wantRough = 0;
    let wantSwell = 0;
    let bump = 0;
    let bed = 0;
    let dull = 0;
    let next = 0;

    for (let i = 0; i < n; i += 1) {

        const t = i / rate;
        const pace = Math.max(0.9, 2.2 - 0.45 * t) / 2.2;

        if (i % 1024 === 0) {
            wantRough = random() * 2 - 1;
            wantSwell = random() * 2 - 1;
        }
        rough += calm * (wantRough - rough);
        swell += slow * (wantSwell - swell);

        // The bumps: fewer and softer as the ball slows.
        let push1 = 0;
        if (random() < 900 * pace / rate) {
            const hard = random();
            push1 = (random() < 0.5 ? -1 : 1) * (0.25 + 2.4 * hard * hard * hard);
        }
        if (next < links.length && i >= links[next]) {
            push1 += 7;
            next += 1;
        }
        bump += soft * (push1 * 14 - bump);
        bed += soft * ((random() * 2 - 1) * 1.9 - bed);

        const drive = (bump + bed) * pace * (1 + 0.5 * rough + 0.65 * swell);
        let sum = 0;
        for (const q of notes) {
            const y = drive * q.g + q.a * q.y1 + q.b * q.y2;
            q.y2 = q.y1;
            q.y1 = y;
            sum += y;
        }

        // Duller as it slows, and dull under the wood before it comes out.
        const open = Math.min(1, Math.max(0, (t - 0.03) / 0.24));
        const top = (700 + 5200 * (pace - 0.41) / 0.59 + 900) * (0.14 + 0.86 * open);
        dull += (1 - Math.exp(-TAU * top / rate)) * (sum - dull);
        out[i] = dull * Math.min(1, t / 0.07) * Math.min(1, (seconds - t) / 0.05);

    }

    let high = 0;
    for (let i = 0; i < n; i += 1) {
        high = Math.max(high, Math.abs(out[i]));
    }

    const whole = new Float32Array(n * 2);
    let before = 0;
    for (let i = 0; i < n; i += 1) {
        const v = 0.9 * Math.tanh((out[i] / (high || 1)) * 1.5);
        whole[2 * i] = (before + v) / 2;
        whole[2 * i + 1] = v;
        before = v;
    }

    return whole;

};

/** A ball arriving at the balls in the rack, and touching once more. */
const landing = (pitch) => (rate, random) => {
    const out = new Float32Array(Math.round(0.34 * rate));
    push(out, rate, 0, pitch, 1);
    for (const [note, level] of [[1352, 0.05], [1893, 0.06], [2521, 0.05], [3270, 0.03]]) {
        ring(out, rate, 0, note, level, 0.03);
    }
    ring(out, rate, 0, 344, 0.06, 0.02, 0.001);
    push(out, rate, 0.15, pitch * 0.9, 0.16);
    room(out, rate, 0.003, 500, 2400, 0.07, 0.35, random);
    return finish(out, 0.9);
};

/** What each kind of take is made of when there is no recording. */
export const MADE = Object.freeze({
    smash: Object.freeze([(rate, random) => {
        const out = new Float32Array(Math.round(0.45 * rate));
        for (let k = 0; k < 9; k += 1) {
            push(out, rate, k === 0 ? 0 : 0.0006 * k + 0.02 * random() * random(), 2250 + 500 * random(), k === 0 ? 1 : 0.75 - 0.06 * k);
        }
        room(out, rate, 0.002, 1000, 3000, 0.3, 0.55, random);
        return finish(out, 0.95);
    }]),
    strike: Object.freeze([cue(860, 0.24, 0.32), cue(790, 0.26, 0.32)]),
    stroke: Object.freeze([cue(740, 0.21, 0.28), cue(690, 0.21, 0.28)]),
    clack: Object.freeze([balls(2450, 0.15, 0.34), balls(2600, 0.135, 0.34)]),
    knock: Object.freeze([balls(2250, 0.13, 0.3), balls(2350, 0.12, 0.3)]),
    kiss: Object.freeze([balls(2000, 0.1, 0.26), balls(2100, 0.095, 0.26)]),
    cushion: Object.freeze([rubber(205), rubber(185)]),
    pocket: Object.freeze([drop, drop]),
    rack: Object.freeze([landing(1950), landing(2080)]),
    roll: Object.freeze([trip]),
    stop: Object.freeze([(rate, random) => {
        const out = new Float32Array(Math.round(0.28 * rate));
        push(out, rate, 0, 1900, 0.9);
        ring(out, rate, 0, 1480, 0.07, 0.05);
        ring(out, rate, 0, 2310, 0.1, 0.042);
        ring(out, rate, 0, 3720, 0.08, 0.034);
        room(out, rate, 0.002, 250, 1600, 0.06, 0.35, random);
        return finish(out, 0.9);
    }]),
    tap: Object.freeze([(rate) => {
        // A small wood block.
        const out = new Float32Array(Math.round(0.08 * rate));
        ring(out, rate, 0, 1180, 0.8, 0.009, 0.0004);
        ring(out, rate, 0, 2350, 0.5, 0.006, 0.0003);
        ring(out, rate, 0, 3900, 0.22, 0.003, 0.0002);
        return finish(out, 0.85);
    }])
});

/**
 * The cloth under a rolling ball: low, without any note in it. A ring
 * (its end runs into its start), made from noise that keeps what the
 * recordings have - most of it under 300 Hz, a breath above.
 */
export function makeCloth(rate, random, seconds = 2.4) {

    const n = Math.round(seconds * rate);
    const join = Math.round(0.2 * rate);
    const raw = new Float32Array(n + join);
    const a = 1 - Math.exp(-TAU * 260 / rate);
    const b = 1 - Math.exp(-TAU * 55 / rate);
    const c = 1 - Math.exp(-TAU * 1100 / rate);
    let l1 = 0;
    let l2 = 0;
    let l3 = 0;
    let air = 0;
    let top = 0;

    for (let i = 0; i < raw.length; i += 1) {
        const white = random() * 2 - 1;
        l1 += a * (white - l1);
        l2 += a * (l1 - l2);
        l3 += b * (l2 - l3);
        air += c * (white - air);
        raw[i] = (l2 - l3) * 3 + (air - l1) * 0.16;
    }

    const out = raw.slice(0, n);

    for (let i = 0; i < join; i += 1) {
        const k = (i / join) * (Math.PI / 2);
        out[i] = raw[i] * Math.sin(k) + raw[n + i] * Math.cos(k);
    }

    for (let i = 0; i < n; i += 1) {
        top = Math.max(top, Math.abs(out[i]));
    }

    for (let i = 0; i < n; i += 1) {
        out[i] *= 0.9 / (top || 1);
    }

    return out;

}
