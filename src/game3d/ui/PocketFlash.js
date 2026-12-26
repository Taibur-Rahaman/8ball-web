import * as THREE from "three";

import { visualPocketCircles } from "../table/PoolTable.js";

// ============================================================
// POCKET FLASH (2026-12-07)
// ============================================================
//
// A ring of light that opens out of a pocket as a ball drops into
// it and fades in well under half a second: lime for an object
// ball, red for the cue ball (a scratch). It is drawn over
// everything (no depth test) so the rail cannot hide the half of a
// corner ring that runs under it.
//
// Display only, and only on the client. Step427A: it is told at
// DROP START (PocketController.onPocket, via GameplayScene), not
// when the drop ends - the burst must play while the ball is
// falling in, scratch included, at the authoritative pocket.
// It moves no ball, decides no foul and is never built on the
// server. Reduced motion gets no flash; the Shot celebrations
// setting gates it (off: no pot burst, small: ring only, full:
// ring + burst; a scratch is foul information, so its red ring
// still shows under small/off, without burst dots under small).

/** How long the pocket ring lasts, ms (Step420C: 420 -> 300,
 * a small glow at the pocket, not a banner moment). */
export const FLASH_MS = 300;

/** How long the small particle burst at the pocket lasts, ms. */
export const BURST_MS = 450;

/** Particles in one pocket burst. */
export const BURST_COUNT = 12;

export const FLASH_COLOR = Object.freeze({
    BALL: 0xC6FF5A,
    CUE_BALL: 0xFF5A55
});

const START_OPACITY = 0.55;

// The ring starts on the hole's edge and ends this much wider.
const GROW = 0.18; // Step427A: ~1.3x hole diameter max, not 1.9x

// In units of the hole's radius: a band just outside its edge.
const RING_INNER = 1.0;
const RING_OUTER = 1.12;

// Just above the cloth.
const RING_Y = 0.01;

function defaultReducedMotion() {
    try {
        return typeof matchMedia === "function" &&
            matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch {
        return false;
    }
}

/** The drawn hole whose centre is nearest (x, z). */
export function nearestHole(holes, x, z) {

    let best = null;
    let bestDistance = Infinity;

    for (const hole of holes) {
        const d = Math.hypot(hole.x - x, hole.z - z);
        if (d < bestDistance) {
            bestDistance = d;
            best = hole;
        }
    }

    return best;

}

export default class PocketFlash {

    /**
     * @param {object} options
     * @param {object} options.scene - the THREE.Scene the table is in
     * @param {Function} [options.raf] - requestAnimationFrame
     * @param {Function} [options.reducedMotion] - () => boolean
     */
    constructor({
        scene = null,
        raf = typeof requestAnimationFrame === "function"
            ? (fn) => requestAnimationFrame(fn)
            : null,
        reducedMotion = defaultReducedMotion,
        celebrationMode = "full"
    } = {}) {

        this.scene = scene;
        this.raf = typeof raf === "function" ? raf : null;
        this.reducedMotion = typeof reducedMotion === "function"
            ? reducedMotion
            : () => false;

        this.setCelebrationMode(celebrationMode);
        this.holes = visualPocketCircles();
        this.active = [];
        this._running = false;
        this._geometry = null;

    }

    /** full | small | off (Settings: Shot celebrations). */
    setCelebrationMode(mode) {
        this.celebrationMode =
            mode === "small" || mode === "off" ? mode : "full";
        return this.celebrationMode;
    }

    /**
     * Step427A: drop-start entry. `event` is PocketController's
     * onPocket payload {number, isCueBall, pocketIndex, pocket} -
     * fired the tick the sensor catches the ball, cue ball too,
     * so the burst plays over the falling ball at the pocket the
     * sensor named, never guessed from a hidden mesh 300ms later.
     */
    pocketAt(event) {
        if (!event || typeof event !== "object") return null;
        const cueBall = event.isCueBall === true ||
            event.number === 0;
        const hole = Number.isInteger(event.pocketIndex) &&
                this.holes[event.pocketIndex]
            ? this.holes[event.pocketIndex]
            : event.pocket
                ? nearestHole(this.holes,
                    event.pocket.x, event.pocket.z)
                : null;
        return hole ? this._flash(hole, cueBall) : null;
    }

    /**
     * Legacy ball-shaped entry (authoritative recovery, tests):
     * the mesh position says which pocket.
     *
     * @returns {object|null} the flash, or null when none was drawn.
     */
    pocket(ball) {
        const at = ball && ball.mesh && ball.mesh.position
            ? ball.mesh.position
            : null;
        if (!at) return null;
        const hole = nearestHole(this.holes, at.x, at.z);
        return hole
            ? this._flash(hole, ball.number === 0)
            : null;
    }

    _flash(hole, cueBall) {

        if (!this.scene || !this.raf || this.reducedMotion()) {
            return null;
        }

        // Celebration gate: off suppresses the pot burst (the
        // scratch ring is foul information and stays); small
        // keeps the ring and drops the burst dots.
        if (this.celebrationMode === "off" && !cueBall) {
            return null;
        }
        const withBurst = this.celebrationMode === "full";

        if (!this._geometry) {
            this._geometry = new THREE.RingGeometry(
                RING_INNER, RING_OUTER, 48);
        }

        const material = new THREE.MeshBasicMaterial({
            color: cueBall
                ? FLASH_COLOR.CUE_BALL
                : FLASH_COLOR.BALL,
            transparent: true,
            opacity: START_OPACITY,
            depthTest: false,
            depthWrite: false
        });

        const mesh = new THREE.Mesh(this._geometry, material);

        // Small burst centred ON the pocket (Step420C issue 6):
        // BURST_COUNT dots radiating from the hole, fading out.
        const burstGeometry = withBurst
            ? new THREE.BufferGeometry() : null;
        const dirs = [];
        let burst = null;
        if (withBurst) {
            const positions = new Float32Array(BURST_COUNT * 3);
            for (let i = 0; i < BURST_COUNT; i += 1) {
                const a = (i / BURST_COUNT) * Math.PI * 2;
                dirs.push([Math.cos(a), Math.sin(a)]);
                positions.set([hole.x, RING_Y + 0.02, hole.z], i * 3);
            }
            burstGeometry.setAttribute("position",
                new THREE.BufferAttribute(positions, 3));
            burst = new THREE.Points(burstGeometry,
                new THREE.PointsMaterial({
                    color: cueBall
                        ? FLASH_COLOR.CUE_BALL : FLASH_COLOR.BALL,
                    size: 0.06, transparent: true, opacity: 0.95,
                    depthTest: false, depthWrite: false
                }));
            burst.renderOrder = 1000;
            this.scene.add(burst);
        }

        // Flat on the table: the ring's own x/y become the table's
        // x/z, so scaling those two follows an oval side pocket too.
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.set(hole.x, RING_Y, hole.z);
        mesh.scale.set(hole.rx, hole.rz, 1);
        mesh.renderOrder = 999;

        this.scene.add(mesh);

        const flash = { mesh, burst, dirs, hole, start: null, cueBall };

        this.active.push(flash);
        this._loop();

        return flash;

    }

    _loop() {

        if (this._running) {
            return;
        }

        this._running = true;
        this.raf((t) => this._tick(t));

    }

    _tick(t) {

        const still = [];

        for (const flash of this.active) {

            if (flash.start === null) {
                flash.start = t;
            }

            const k = Math.min(1, (t - flash.start) / FLASH_MS);
            const grow = 1 + GROW * (1 - Math.pow(1 - k, 3));

            flash.mesh.scale.set(flash.hole.rx * grow, flash.hole.rz * grow, 1);
            flash.mesh.material.opacity = START_OPACITY * (1 - k);
            flash.mesh.visible = k < 1;

            const bk = Math.min(1, (t - flash.start) /
                (flash.burst ? BURST_MS : FLASH_MS));
            if (flash.burst) {
                const pos = flash.burst.geometry.attributes.position;
                const reach = flash.hole.rx * (0.35 + 0.75 * (1 - Math.pow(1 - bk, 2)));
                for (let i = 0; i < flash.dirs.length; i += 1) {
                    pos.setXYZ(i,
                        flash.hole.x + flash.dirs[i][0] * reach,
                        RING_Y + 0.02 + 0.12 * bk,
                        flash.hole.z + flash.dirs[i][1] * reach);
                }
                pos.needsUpdate = true;
                flash.burst.material.opacity = 0.95 * (1 - bk);
            }

            if (bk >= 1) {
                this._remove(flash);
            } else {
                still.push(flash);
            }

        }

        this.active = still;

        if (still.length > 0) {
            this.raf((next) => this._tick(next));
        } else {
            this._running = false;
        }

    }

    _remove(flash) {

        if (this.scene) {
            this.scene.remove(flash.mesh);
        }

        flash.mesh.material.dispose();
        if (flash.burst) {
            if (this.scene) this.scene.remove(flash.burst);
            flash.burst.geometry.dispose();
            flash.burst.material.dispose();
        }

    }

    /** Takes every flash away now and frees the shared ring. */
    dispose() {

        for (const flash of this.active) {
            this._remove(flash);
        }

        this.active = [];
        this._running = false;

        if (this._geometry) {
            this._geometry.dispose();
            this._geometry = null;
        }

    }

}
