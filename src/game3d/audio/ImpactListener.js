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
//   the cue ball jolted from rest    -> the cue strike
//   a jolted ball at a rail          -> cushion
//   a ball newly in the pocketed set -> pocket drop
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

export default class ImpactListener {

    /**
     * @param {object} options
     * @param {object} options.sound - strike/clack/cushion/pocket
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
        // Step500: balls whose drop has been heard. The cue ball
        // never enters `pocketed` (a scratch parks it, body
        // intact), so listening only to that set meant a scratch
        // made NO pocket sound and no haptic, and an object ball
        // was heard only when its 300ms drop animation ENDED.
        // The drop-start set (`animating`) is heard instead, once.
        this._dropping = new Set();

    }

    reset() {
        this._last.clear();
        this._pocketed.clear();
        this._dropping.clear();
    }

    /** One frame. `scene` needs balls (or rack.balls) and pockets. */
    update(scene) {

        if (!this.sound || !scene) {
            return 0;
        }

        const balls = scene.balls || (scene.rack && scene.rack.balls) || [];
        const pocketed = scene.pockets && scene.pockets.pocketed;

        let played = 0;

        // ---- drop start (Step500) ----
        // Heard at the moment the ball starts falling, cue ball
        // included. A ball heard here is not heard again when it
        // lands in `pocketed` below.
        const animating = scene.pockets && scene.pockets.animating;
        if (animating) {
            for (const ball of animating.keys()) {
                if (!this._dropping.has(ball)) {
                    this._dropping.add(ball);
                    this._pocketed.add(ball);
                    const last = this._last.get(ball);
                    if (played < MAX_PER_FRAME) {
                        this.sound.pocket(last ? last.speed : 8);
                        played += 1;
                    }
                    if (this.haptics) {
                        this.haptics.pocket(ball.number === 0);
                    }
                }
            }
            // Drop over and ball back in play (cue respot): the
            // next drop of the same ball must be heard again.
            for (const ball of this._dropping) {
                if (!animating.has(ball) &&
                    !(pocketed && pocketed.has(ball))) {
                    this._dropping.delete(ball);
                    this._pocketed.delete(ball);
                }
            }
        }

        // ---- pockets ----
        if (pocketed) {

            for (const ball of pocketed) {
                if (!this._pocketed.has(ball)) {
                    this._pocketed.add(ball);
                    const last = this._last.get(ball);
                    if (played < MAX_PER_FRAME) {
                        this.sound.pocket(last ? last.speed : 8);
                        played += 1;
                    }
                    if (this.haptics) {
                        this.haptics.pocket(ball.number === 0);
                    }
                    if (this.effects &&
                        typeof this.effects.pocket === "function") {
                        try {
                            this.effects.pocket(ball, last || null);
                        } catch {
                            // A visual that fails must not stop the
                            // sound of the next pot.
                        }
                    }
                }
            }

            // re-racks and resets take balls back out of the set
            // (a ball still dropping stays: it was heard at drop
            // start and must not be heard again on landing)
            for (const ball of this._pocketed) {
                if (!pocketed.has(ball) && !this._dropping.has(ball)) {
                    this._pocketed.delete(ball);
                }
            }

        }

        // ---- this frame's state ----
        const now = [];

        for (const ball of balls) {

            if (!ball || !ball.body || (pocketed && pocketed.has(ball)) ||
                (animating && animating.has(ball))) {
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

            now.push({ ball, x: p.x, z: p.z, speed, jolt, before: last ? last.speed : 0 });

            this._last.set(ball, { vx: v.x, vz: v.z, speed });

        }

        const hit = now.filter((s) => s.jolt > IMPACT_THRESHOLD)
            .sort((a, b) => b.jolt - a.jolt);

        const heard = new Set();
        const touch = 2 * this.r + 0.03;
        const railX = this.halfWidth - this.r - 0.04;
        const railZ = this.halfLength - this.r - 0.04;

        for (const s of hit) {

            if (played >= MAX_PER_FRAME) {
                break;
            }

            if (heard.has(s)) {
                continue;
            }

            // Ball on ball: the other ball of the pair is jolted too.
            const other = now.find((o) => o !== s &&
                o.jolt > IMPACT_THRESHOLD * 0.5 &&
                Math.hypot(o.x - s.x, o.z - s.z) < touch);

            if (other) {
                heard.add(s);
                heard.add(other);
                this.sound.clack(Math.max(s.jolt, other.jolt));
                played += 1;
                continue;
            }

            heard.add(s);

            // From rest with no ball touching it: only the cue does
            // that - even to a cue ball frozen on a rail.
            if (s.ball.number === 0 && s.before < REST_SPEED) {
                const power = Math.min(1, s.speed / 40);
                this.sound.strike(power);
                if (this.haptics) {
                    this.haptics.strike(power);
                }
                played += 1;
                continue;
            }

            if (Math.abs(s.x) > railX || Math.abs(s.z) > railZ) {
                this.sound.cushion(s.jolt);
                played += 1;
            }

        }

        return played;

    }

}
