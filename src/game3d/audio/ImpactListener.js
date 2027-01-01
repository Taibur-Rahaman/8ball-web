import { TABLE } from "../table/PoolTable.js";
import { BALL_RADIUS } from "../physics/PhysicsConstants.js";

// ============================================================
// IMPACT LISTENER (2026-12-07)
// ============================================================
//
// Hears the table. After each physics step it compares every ball's
// velocity with the previous frame: a sudden change is an impact,
// and where the ball is says what it hit.
//
//   two balls touching, both jolted  -> ball on ball (one clack)
//   many at once, hard               -> the pack breaking (one crack)
//   the cue ball jolted from rest    -> the cue strike
//   a jolted ball at a rail          -> cushion
//   a ball dropping into a pocket    -> pocket, at the moment it
//                                       meets the back of it
//   whatever still rolls             -> the cloth, one soft sound
//
// Every sound is told where on the table it happened, so it can come
// from there (2027-01-01).
//
// ---- WHAT HAPPENED BETWEEN TWO LOOKS (2027-01-01) ----
//
// The table is looked at once a frame, and a ball that has just been
// hit at 12 u/s is 0.2 away by then. It used to count as a hit only if
// the two balls were still side by side when looked at, so most good
// shots were never heard: rolling one ball into another 40 times at
// 12 u/s made a sound 9 times, and close to a rail it was taken for
// the cushion. Now both jolted balls are followed back along the way
// they went, and forward along the way they came, over the time since
// the last look: if that brings them together, they met. A cushion is
// told the same way.
//
// ---- A POT IS HEARD WHEN IT IS SEEN (2027-01-01) ----
//
// The game counts a ball as potted 0.3 s after it starts to drop, and
// the sound used to wait for that: the ball was already lying in the
// pocket when it was heard to hit it. The cue ball is never counted,
// so a scratch made no sound at all. Now the listener watches the
// balls that are dropping (PocketController.animating). The drawn
// drop (table/PocketDrop.js) leaves on the record when the ball will
// meet the back wall and how fast, and the sound is set for then.
// Where there is no drawn drop, it comes a moment after the start.
//
// With a Haptics object it also buzzes the phone: on a pocket (a
// double buzz for the cue ball) and lightly on the strike.
//
// Read-only by construction: it calls getVelocity()/getPosition()
// and reads the pocketed set, and touches nothing. The game's
// physics, rules and network code never know it exists. Because it
// listens to whatever the table does, it works the same offline, in
// an online replay and in a tournament.

/** A change in velocity (units/s, one frame) that counts as a hit. */
export const IMPACT_THRESHOLD = 0.6;

/** Below this the cue ball counts as at rest before a strike. */
const REST_SPEED = 0.05;

/** Sounds per frame at most: a break would otherwise be a wall. */
const MAX_PER_FRAME = 5;

/** This many object balls jolted together, this hard: the pack breaks. */
const PACK = 4;
const PACK_SPEED = 7;

/** A drop nobody has drawn is heard this long after it starts (s). */
const DROP_WAIT = 0.05;

/** The longest time between two looks that is still followed (s). */
const LONGEST_LOOK = 0.12;

/**
 * When something at (dx, dz), moving at (wx, wz), first comes within
 * `near` of the middle: seconds from now, within `time`. Infinity
 * when it does not.
 */
export function meets(dx, dz, wx, wz, near, time) {

    const c = dx * dx + dz * dz - near * near;

    if (c <= 0) {
        return 0;
    }

    const a = wx * wx + wz * wz;
    const b = dx * wx + dz * wz;

    if (a < 1e-9 || b >= 0) {
        return Infinity;                // at rest, or going apart
    }

    const under = b * b - a * c;

    if (under < 0) {
        return Infinity;                // passes by
    }

    const at = (-b - Math.sqrt(under)) / a;

    return at <= time ? at : Infinity;

}

export default class ImpactListener {

    /**
     * @param {object} options
     * @param {object} options.sound - strike/clack/cushion/pocket, and
     *   smash/cloth where it has them
     * @param {object} [options.haptics] - pocket(scratch)/strike(power)
     * @param {object} [options.effects] - pocket(ball, last): a visual
     *   on each pot. Told, never asked: what it does cannot reach the
     *   table. The game passes none since the owner took the pocket
     *   ring (PocketFlash) off, 2026-12-07.
     * @param {number} [options.ballRadius]
     * @param {number} [options.halfWidth]  - play area, x
     * @param {number} [options.halfLength] - play area, z
     */
    constructor({
        sound,
        haptics = null,
        effects = null,
        ballRadius = BALL_RADIUS,
        halfWidth = TABLE.PLAY_WIDTH / 2,
        halfLength = TABLE.PLAY_LENGTH / 2
    } = {}) {

        this.sound = sound;
        this.haptics = haptics;
        this.effects = effects;
        this.r = ballRadius;
        this.halfWidth = halfWidth;
        this.halfLength = halfLength;

        this._last = new Map();
        this._pocketed = new Set();

        /** Balls dropping now: { speed, at, looks, heard }. */
        this._dropping = new Map();

    }

    reset() {
        this._last.clear();
        this._pocketed.clear();
        this._dropping.clear();
    }

    /** The cue: the sound and the faint tap, from the speed it gave. */
    _strike(speed, at) {

        const power = Math.min(1, speed / 40);

        this.sound.strike(power, { x: at.x, z: at.z });

        if (this.haptics) {
            this.haptics.strike(power);
        }

    }

    /** One pot: the sound (in `wait` seconds), the buzz, the visual. */
    _pot(ball, speed, at, wait, last) {

        this.sound.pocket(speed, at, wait);

        this._buzz(ball, last);

    }

    _buzz(ball, last) {

        if (this.haptics) {
            this.haptics.pocket(ball.number === 0);
        }

        if (this.effects && typeof this.effects.pocket === "function") {
            try {
                this.effects.pocket(ball, last || null);
            } catch {
                // A visual that fails must not stop the sound of
                // the next pot.
            }
        }

    }

    /** The balls dropping right now. Returns how many were heard. */
    _hearDrops(dropping, played) {

        for (const [ball, record] of dropping) {

            let drop = this._dropping.get(ball);

            if (!drop) {
                const last = this._last.get(ball);
                const x = last ? last.x : Number(record && record.fromX);
                const z = last ? last.z : Number(record && record.fromZ);
                drop = {
                    last: last || null,
                    speed: last ? last.speed : 8,
                    at: Number.isFinite(x) && Number.isFinite(z) ? { x, z } : null,
                    looks: 0,
                    heard: false
                };
                this._dropping.set(ball, drop);
            }

            if (drop.heard) {
                continue;
            }

            // The drop is drawn after this look at the table, so its
            // plan is there on the next one. A drop that says nothing
            // about where it starts is not drawn: it is heard at once.
            const knock = record && record.knock;
            const drawn = Boolean(record) && Number.isFinite(record.fromX);

            if (!knock && drawn && drop.looks < 1) {
                drop.looks += 1;
                continue;
            }

            drop.heard = true;

            if (played >= MAX_PER_FRAME) {
                this._buzz(ball, drop.last);
                continue;
            }

            const since = Number(record && record.elapsed) || 0;
            const wait = knock ? Math.max(0, knock.at - since) : Math.max(0, DROP_WAIT - since);

            this._pot(ball, knock ? knock.speed : drop.speed, drop.at, wait, drop.last);
            played += 1;

        }

        for (const ball of this._dropping.keys()) {
            if (!dropping.has(ball)) {
                this._dropping.delete(ball);
            }
        }

        return played;

    }

    /**
     * How close two jolted balls came since the last look: 0 when they
     * are side by side now, else the seconds to where they met.
     * Infinity when they did not.
     */
    _met(a, b, time) {

        if (Math.hypot(a.x - b.x, a.z - b.z) < 2 * this.r + 0.03) {
            return 0;
        }

        const near = 2 * this.r + 0.012;

        // Back along the way they went...
        const back = meets(a.x - b.x, a.z - b.z, b.vx - a.vx, b.vz - a.vz, near, time);

        // ...or forward along the way they came.
        const came = a.seen && b.seen
            ? meets(a.seen.x - b.seen.x, a.seen.z - b.seen.z,
                a.seen.vx - b.seen.vx, a.seen.vz - b.seen.vz, near, time)
            : Infinity;

        return Math.min(back, came);

    }

    /** Was this ball at a rail at any moment since the last look? */
    _atRail(s, time) {

        const railX = this.halfWidth - this.r - 0.04;
        const railZ = this.halfLength - this.r - 0.04;
        const at = (x, z) => Math.abs(x) > railX || Math.abs(z) > railZ;

        return at(s.x, s.z) ||
            at(s.x - s.vx * time, s.z - s.vz * time) ||
            Boolean(s.seen) && (at(s.seen.x, s.seen.z) ||
                at(s.seen.x + s.seen.vx * time, s.seen.z + s.seen.vz * time));

    }

    /** One frame. `scene` needs balls (or rack.balls) and pockets. */
    update(scene) {

        if (!this.sound || !scene) {
            return 0;
        }

        const balls = scene.balls || (scene.rack && scene.rack.balls) || [];
        const pocketed = scene.pockets && scene.pockets.pocketed;

        let played = 0;

        // ---- pockets ----
        if (pocketed) {

            // Counted now. One that was heard dropping was this same pot.
            for (const ball of pocketed) {
                if (!this._pocketed.has(ball)) {
                    this._pocketed.add(ball);
                    const drop = this._dropping.get(ball);
                    if (drop && drop.heard) {
                        continue;
                    }
                    const last = this._last.get(ball);
                    if (played < MAX_PER_FRAME) {
                        this._pot(ball, last ? last.speed : 8, last ? { x: last.x, z: last.z } : null, 0, last);
                        played += 1;
                    } else {
                        this._buzz(ball, last);
                    }
                }
            }

            const dropping = scene.pockets.animating;

            if (dropping instanceof Map && (dropping.size > 0 || this._dropping.size > 0)) {
                played = this._hearDrops(dropping, played);
            }

            // re-racks and resets take balls back out of the set
            for (const ball of this._pocketed) {
                if (!pocketed.has(ball)) {
                    this._pocketed.delete(ball);
                }
            }

        }

        // ---- this frame's state ----
        const now = [];
        let rolling = 0;

        // How long it is since the last look, told by the balls: none
        // has gone further than its faster speed would take it.
        let since = 0;

        for (const ball of balls) {

            if (!ball || !ball.body || (pocketed && pocketed.has(ball)) ||
                this._dropping.has(ball)) {
                this._last.delete(ball);
                continue;
            }

            const p = ball.getPosition();
            const v = ball.getVelocity();
            const speed = Math.hypot(v.x, v.z);
            const last = this._last.get(ball);

            // A ball seen for the first time is only learned - except
            // the cue ball, which may be struck on the very first frame
            // the listener sees it (it can only have been at rest).
            const jolt = last
                ? Math.hypot(v.x - last.vx, v.z - last.vz)
                : (ball.number === 0 ? speed : 0);

            now.push({
                ball, x: p.x, z: p.z, vx: v.x, vz: v.z, speed, jolt,
                before: last ? last.speed : 0, seen: last || null
            });

            const fast = last ? Math.max(speed, last.speed) : 0;

            if (fast > 0.3) {
                since = Math.max(since, Math.hypot(p.x - last.x, p.z - last.z) / fast);
            }

            this._last.set(ball, { vx: v.x, vz: v.z, speed, x: p.x, z: p.z });
            rolling += speed * speed;

        }

        // The cloth under every ball that rolls. Many balls together
        // are louder than one, but far less than as many times as loud.
        if (typeof this.sound.cloth === "function") {
            this.sound.cloth(Math.sqrt(rolling));
        }

        const hit = now.filter((s) => s.jolt > IMPACT_THRESHOLD)
            .sort((a, b) => b.jolt - a.jolt);

        const heard = new Set();
        const time = Math.min(LONGEST_LOOK, since * 1.25 + 0.004);

        // ---- the pack ----
        //
        // A break is not five clacks in the same instant but one crack:
        // the whole pack gives at once, and its balls click apart over
        // the next moments (those are heard below, frame by frame).
        if (hit.length >= PACK && hit[0].jolt > PACK_SPEED &&
            typeof this.sound.smash === "function") {

            const pack = hit.filter((s) => s.ball.number !== 0 &&
                now.some((o) => o !== s && o.jolt > IMPACT_THRESHOLD * 0.5 &&
                    this._met(s, o, time) < Infinity));

            if (pack.length >= PACK) {

                const first = pack[0];
                this.sound.smash(hit[0].jolt, { x: first.x, z: first.z });
                played += 1;

                for (const s of pack) {
                    heard.add(s);
                }

                // The cue ball struck on this same frame is still heard
                // below; one that only ran into the pack is part of it.
                const cue = hit.find((s) => s.ball.number === 0);
                if (cue && !(cue.before < REST_SPEED)) {
                    heard.add(cue);
                }

            }

        }

        for (const s of hit) {

            if (played >= MAX_PER_FRAME) {
                break;
            }

            if (heard.has(s)) {
                continue;
            }

            // Ball on ball: the other ball of the pair is jolted too. Of
            // several, the one it is nearest to having just met. Only a
            // ball can set a resting ball going, so for one of those the
            // other may have as good as stopped.
            const lay = s.ball.number !== 0 && s.before < REST_SPEED;
            const least = lay ? REST_SPEED : IMPACT_THRESHOLD * 0.5;
            let other = null;
            let nearest = Infinity;

            for (const o of now) {
                if (o === s || !(o.jolt > least)) {
                    continue;
                }
                const met = this._met(s, o, time);
                if (met < nearest) {
                    nearest = met;
                    other = o;
                }
            }

            if (other) {
                heard.add(s);
                heard.add(other);

                // Both lay still and one is the cue ball: it was struck
                // and had reached the other before this look.
                const cue = s.ball.number === 0 ? s : other.ball.number === 0 ? other : null;

                if (cue && s.before < REST_SPEED && other.before < REST_SPEED) {
                    this._strike(Math.max(s.speed, other.speed), cue);
                    played += 1;
                }

                this.sound.clack(Math.max(s.jolt, other.jolt),
                    { x: (s.x + other.x) / 2, z: (s.z + other.z) / 2 });
                played += 1;
                continue;
            }

            heard.add(s);

            if (lay) {
                this.sound.clack(s.jolt, { x: s.x, z: s.z });
                played += 1;
                continue;
            }

            // From rest with no ball touching it: only the cue does
            // that - even to a cue ball frozen on a rail.
            if (s.ball.number === 0 && s.before < REST_SPEED) {
                this._strike(s.speed, s);
                played += 1;
                continue;
            }

            if (this._atRail(s, time)) {
                this.sound.cushion(s.jolt, { x: s.x, z: s.z });
                played += 1;
            }

        }

        return played;

    }

}
