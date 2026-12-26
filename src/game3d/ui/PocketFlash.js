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
// Display only, and only on the client. ImpactListener tells it
// about each pot - that listener reads the table and changes
// nothing - and this draws a mesh, fades it and takes it away. It
// moves no ball, decides no foul and is never built on the server.
// A device that asks for reduced motion gets no flash at all.

/** How long the pocket ring lasts, ms (Step420C: 420 -> 300,
 * a small glow at the pocket, not a banner moment). */
export const FLASH_MS = 300;

/** How long the small particle burst at the pocket lasts, ms. */
export const BURST_MS = 600;

/** Particles in one pocket burst. */
export const BURST_COUNT = 12;

export const FLASH_COLOR = Object.freeze({
    BALL: 0xC6FF5A,
    CUE_BALL: 0xFF5A55
});

const START_OPACITY = 0.7;

// The ring starts on the hole's edge and ends this much wider.
const GROW = 0.45; // Step420C: small burst, not a big ring

// In units of the hole's radius: a band just outside its edge.
const RING_INNER = 1.0;
const RING_OUTER = 1.22;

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
        reducedMotion = defaultReducedMotion
    } = {}) {

        this.scene = scene;
        this.raf = typeof raf === "function" ? raf : null;
        this.reducedMotion = typeof reducedMotion === "function"
            ? reducedMotion
            : () => false;

        this.holes = visualPocketCircles();
        this.active = [];
        this._running = false;
        this._geometry = null;

    }

    /**
     * A ball has just been potted. `ball` is the rack's ball; its
     * mesh is at the pocket mouth by now, which says which pocket.
     *
     * @returns {object|null} the flash, or null when none was drawn.
     */
    pocket(ball) {

        if (!this.scene || !this.raf || this.reducedMotion()) {
            return null;
        }

        const at = ball && ball.mesh && ball.mesh.position
            ? ball.mesh.position
            : null;

        if (!at) {
            return null;
        }

        const hole = nearestHole(this.holes, at.x, at.z);

        if (!hole) {
            return null;
        }

        if (!this._geometry) {
            this._geometry = new THREE.RingGeometry(
                RING_INNER, RING_OUTER, 48);
        }

        const material = new THREE.MeshBasicMaterial({
            color: ball.number === 0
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
        const burstGeometry = new THREE.BufferGeometry();
        const positions = new Float32Array(BURST_COUNT * 3);
        const dirs = [];
        for (let i = 0; i < BURST_COUNT; i += 1) {
            const a = (i / BURST_COUNT) * Math.PI * 2;
            dirs.push([Math.cos(a), Math.sin(a)]);
            positions.set([hole.x, RING_Y + 0.02, hole.z], i * 3);
        }
        burstGeometry.setAttribute("position",
            new THREE.BufferAttribute(positions, 3));
        const burst = new THREE.Points(burstGeometry,
            new THREE.PointsMaterial({
                color: ball.number === 0
                    ? FLASH_COLOR.CUE_BALL : FLASH_COLOR.BALL,
                size: 0.09, transparent: true, opacity: 0.95,
                depthTest: false, depthWrite: false
            }));
        burst.renderOrder = 1000;
        this.scene.add(burst);

        // Flat on the table: the ring's own x/y become the table's
        // x/z, so scaling those two follows an oval side pocket too.
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.set(hole.x, RING_Y, hole.z);
        mesh.scale.set(hole.rx, hole.rz, 1);
        mesh.renderOrder = 999;

        this.scene.add(mesh);

        const flash = { mesh, burst, dirs, hole, start: null, cueBall: ball.number === 0 };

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

            const bk = Math.min(1, (t - flash.start) / BURST_MS);
            if (flash.burst) {
                const pos = flash.burst.geometry.attributes.position;
                const reach = flash.hole.rx * (0.4 + 1.5 * (1 - Math.pow(1 - bk, 2)));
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
