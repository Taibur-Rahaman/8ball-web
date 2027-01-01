import * as THREE from "three";

import {
    getBallTexture,
    getBallHexColor
} from "../balls/BallTextures.js";

// ============================================================
// REPLAY 3D PLAYER (2026-12-15, defect B)
// ============================================================
//
// The missing re-render piece: a recorded shot clip (the
// deterministic frame spec BestShotClip builds server-side)
// drawn on a real 3D table - cloth, cushions, pockets, lit
// numbered balls that roll - instead of flat 2D dots.
//
// ---- WHY A SEPARATE LIGHTWEIGHT SCENE ----
// Pool3D/GameplayScene own the live match: physics, input,
// network, HUD. Reusing them for a replay would mean a second
// WebGL renderer plus a Rapier world whose only job is to be
// overridden by recorded positions every frame, and it would
// risk touching live-match state. This player owns nothing but
// meshes: no physics, no input, no network, no money. It is
// dynamically imported by ReplaysView on the first 3D tap, so
// neither Three.js nor this file costs the lobby bundle.
//
// ---- HONEST FIDELITY (unchanged) ----
// The server records the pre-shot table and, via the next
// shot, the post-shot table; it does not record trajectories.
// Frames interpolate between those recorded endpoints (the
// clip's `fidelity` says which endpoints). This player only
// smooths between the clip's 12 fps frames for display; it
// never re-simulates physics and must never be described as
// doing so. A potted ball sinks as its frame visibility ends.
//
// Geometry literals mirror the live table (PoolTable TABLE:
// play area 4.8 x 9.6, cloth top y=0) and the game ball
// (PoolMatchState BALL_RADIUS). They are literals, not
// imports, so this lazy chunk does not drag the ornate table
// builder or the physics constants in; the test pins them.

export const REPLAY_TABLE = Object.freeze({
    PLAY_WIDTH: 4.8,
    PLAY_LENGTH: 9.6,
    RAIL_WIDTH: 0.5,
    BALL_RADIUS: 0.143451,
    POCKET_RADIUS: 0.19
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const finite = (v, fallback = 0) =>
    Number.isFinite(v) ? v : fallback;

/** A recorded position, bounded so a stray value can never
 *  paint a ball off the table furniture. Pure. */
function bounded(x, z) {
    return {
        x: clamp(finite(x),
            -REPLAY_TABLE.PLAY_WIDTH / 2 - 0.2,
            REPLAY_TABLE.PLAY_WIDTH / 2 + 0.2),
        z: clamp(finite(z),
            -REPLAY_TABLE.PLAY_LENGTH / 2 - 0.2,
            REPLAY_TABLE.PLAY_LENGTH / 2 + 0.2)
    };
}

function lerpBall(a, b, t) {
    if (!a && !b) {
        return null;
    }
    const from = a || b;
    const to = b || a;
    const pos = bounded(
        from.x + (to.x - from.x) * t,
        from.z + (to.z - from.z) * t);
    const wasVisible = !a || a.visible !== false;
    const isVisible = !b || b.visible !== false;
    return {
        ...pos,
        // Visible until the drop completes; `drop` 0..1 sinks
        // the ball into the pocket over the final frame span.
        visible: wasVisible || isVisible,
        drop: wasVisible && !isVisible ? t : 0
    };
}

/**
 * The display frame of a clip at tMs: the clip's recorded
 * frames linearly interpolated, so 12 fps data plays smooth
 * at display rate. Pure and total: malformed clips yield an
 * empty frame, never a throw.
 *
 * @returns {{tMs:number, phase:string,
 *   cue:object|null, balls:Array<object>}}
 */
export function interpolateClipFrame(clip, tMs) {
    const frames = clip && Array.isArray(clip.frames)
        ? clip.frames.filter((f) => f && Number.isFinite(f.tMs))
        : [];
    if (frames.length === 0) {
        return { tMs: 0, phase: "aim", cue: null, balls: [] };
    }
    const duration = Number.isFinite(clip.durationMs)
        ? clip.durationMs
        : frames[frames.length - 1].tMs;
    const t = clamp(finite(tMs), 0, Math.max(0, duration));

    let hi = frames.findIndex((f) => f.tMs >= t);
    if (hi === -1) {
        hi = frames.length - 1;
    }
    const b = frames[hi];
    const a = hi > 0 ? frames[hi - 1] : b;
    const span = b.tMs - a.tMs;
    const frac = span > 0 ? clamp((t - a.tMs) / span, 0, 1) : 0;

    const byNumber = (frame) => {
        const map = new Map();
        for (const ball of frame.balls || []) {
            if (ball && Number.isInteger(ball.number) &&
                ball.number >= 1 && ball.number <= 15) {
                map.set(ball.number, ball);
            }
        }
        return map;
    };
    const aBalls = byNumber(a);
    const bBalls = byNumber(b);
    const numbers = [...new Set([...aBalls.keys(), ...bBalls.keys()])]
        .sort((x, y) => x - y);

    return {
        tMs: t,
        phase: (frac < 1 ? a.phase : b.phase) || "settle",
        cue: lerpBall(a.cue || null, b.cue || null, frac),
        balls: numbers.map((number) => ({
            number,
            ...lerpBall(aBalls.get(number) || null,
                bBalls.get(number) || null, frac)
        }))
    };
}

/**
 * Which shots of a replay can be re-rendered, in order. A
 * shot with no recorded pre-shot table cannot (the clip
 * endpoint answers CLIP_TABLE_MISSING); the full-match player
 * skips those honestly instead of fabricating a table. Pure.
 */
export function replay3DPlan(shots) {
    return (Array.isArray(shots) ? shots : [])
        .map((shot, index) => ({
            index,
            shotNumber: shot && Number.isInteger(shot.n)
                ? shot.n : null,
            hasTable: Boolean(shot && shot.table &&
                shot.table.cue &&
                Number.isFinite(shot.table.cue.x) &&
                Number.isFinite(shot.table.cue.z) &&
                Array.isArray(shot.table.balls))
        }))
        .filter((entry) => entry.shotNumber !== null);
}

export default class Replay3DPlayer {

    /**
     * @param {HTMLElement} container - sized host element
     * @param {object} [options]
     * @param {object} [options.three] - injected for tests
     * @param {Function} [options.ballTexture]
     * @param {Function} [options.ballColor]
     */
    constructor(container, options = {}) {
        if (!container) {
            throw new Error("Replay3DPlayer needs a container.");
        }
        this.THREE = options.three || THREE;
        this.container = container;
        this._ballTexture = options.ballTexture || getBallTexture;
        this._ballColor = options.ballColor || getBallHexColor;
        this._prev = new Map();
        this._disposed = false;
        this._build();
    }

    _build() {
        const T = this.THREE;
        const { PLAY_WIDTH: W, PLAY_LENGTH: L,
            RAIL_WIDTH: R, BALL_RADIUS: BR } = REPLAY_TABLE;

        this.renderer = new T.WebGLRenderer({ antialias: true });
        const dpr = typeof window !== "undefined" &&
            Number.isFinite(window.devicePixelRatio)
            ? window.devicePixelRatio : 1;
        // Step440B: cap 3 like the live board (Step438) - 1.5
        // rendered the replay at half a DPR-3 phone's
        // resolution and upscaled it blurry.
        this.renderer.setPixelRatio(Math.min(dpr, 3));
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = T.PCFSoftShadowMap;
        if (this.renderer.domElement) {
            this.renderer.domElement.style.display = "block";
            this.renderer.domElement.style.width = "100%";
            this.renderer.domElement.style.height = "100%";
            // Wave 26 B19 chrome: prototype stage framing.
            this.renderer.domElement.className =
                "px p3d-replay3d__canvas";
            this.container.appendChild(this.renderer.domElement);
        }

        this.scene = new T.Scene();
        this.scene.background = new T.Color(0x070a07);

        this.camera = new T.PerspectiveCamera(40, 1.4, 0.1, 100);
        // Tilted broadcast view down the long axis: the whole
        // table plus rails fits a landscape card, balls keep
        // readable size, pocket drops read as depth.
        this.camera.position.set(0, 8.6, 8.2);
        this.camera.lookAt(0, 0, -0.3);

        this.scene.add(new T.HemisphereLight(0xffffff, 0x1a2418, 0.85));
        const lamp = new T.DirectionalLight(0xfff2d8, 2.2);
        lamp.position.set(2.5, 9, 3);
        lamp.castShadow = true;
        lamp.shadow.mapSize.set(1024, 1024);
        lamp.shadow.camera.left = -4;
        lamp.shadow.camera.right = 4;
        lamp.shadow.camera.top = 7;
        lamp.shadow.camera.bottom = -7;
        this.scene.add(lamp);

        const mat = (color, roughness = 0.85) =>
            new T.MeshStandardMaterial({ color, roughness });

        // Cloth slab, top face exactly y=0 like the live table.
        const cloth = new T.Mesh(
            new T.BoxGeometry(W + R * 0.7, 0.22, L + R * 0.7),
            mat(0x1e6b3a, 0.95));
        cloth.position.y = -0.11;
        cloth.receiveShadow = true;
        this.scene.add(cloth);

        // Timber rails + darker cushion noses on the play edge.
        const railMat = mat(0x4a2c17, 0.6);
        const cushionMat = mat(0x14532d, 0.9);
        const rail = (w, d, x, z) => {
            const mesh = new T.Mesh(
                new T.BoxGeometry(w, 0.34, d), railMat);
            mesh.position.set(x, 0.05, z);
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            this.scene.add(mesh);
        };
        const cushion = (w, d, x, z) => {
            const mesh = new T.Mesh(
                new T.BoxGeometry(w, 0.2, d), cushionMat);
            mesh.position.set(x, 0.02, z);
            mesh.receiveShadow = true;
            this.scene.add(mesh);
        };
        for (const side of [-1, 1]) {
            rail(R, L + R * 2, side * (W / 2 + R / 2), 0);
            rail(W + R * 2, R, 0, side * (L / 2 + R / 2));
            cushion(0.14, L, side * (W / 2 + 0.07), 0);
            cushion(W, 0.14, 0, side * (L / 2 + 0.07));
        }

        // Pockets: dark wells at the six recorded positions.
        const pocketGeo = new T.CylinderGeometry(
            REPLAY_TABLE.POCKET_RADIUS,
            REPLAY_TABLE.POCKET_RADIUS * 0.8, 0.3, 24);
        const pocketMat = mat(0x050505, 1);
        for (const x of [-W / 2, W / 2]) {
            for (const z of [-L / 2, 0, L / 2]) {
                const pocket = new T.Mesh(pocketGeo, pocketMat);
                pocket.position.set(x, -0.08, z);
                this.scene.add(pocket);
            }
        }

        // Sixteen reusable ball meshes; a replay only ever
        // moves/hides them, never allocates per frame.
        this.balls = new Map();
        const sphere = new T.SphereGeometry(BR, 28, 20);
        for (let number = 0; number <= 15; number += 1) {
            const striped = number >= 9;
            const map = this._ballTexture(number, striped);
            // Same glossy clearcoat finish as the live balls
            // (PoolBall), so a replay ball reads as the same
            // polished ball; the number disc is in the texture,
            // so it rolls with the mesh in _place().
            const BallMaterial =
                T.MeshPhysicalMaterial || T.MeshStandardMaterial;
            const mesh = new T.Mesh(sphere,
                new BallMaterial({
                    color: map ? 0xffffff
                        : this._ballColor(number, striped),
                    map: map || null,
                    roughness: 0.045, // Step450E match live PoolBall
                    metalness: 0.0,
                    clearcoat: 1,
                    clearcoatRoughness: 0.03,
                    specularIntensity: 1.15,
                    envMapIntensity: 1.35
                }));
            mesh.castShadow = true;
            mesh.visible = false;
            this.scene.add(mesh);
            this.balls.set(number, mesh);
        }

        // Cue stick, shown over the aim/strike phases only.
        this.cueStick = new T.Group();
        const shaft = new T.Mesh(
            new T.CylinderGeometry(0.016, 0.03, 3.4, 10),
            mat(0xd9b380, 0.55));
        shaft.rotation.x = Math.PI / 2;
        shaft.position.z = 1.7;
        const butt = new T.Mesh(
            new T.CylinderGeometry(0.032, 0.034, 0.9, 10),
            mat(0x2b1a10, 0.6));
        butt.rotation.x = Math.PI / 2;
        butt.position.z = 3.6;
        this.cueStick.add(shaft, butt);
        this.cueStick.visible = false;
        this.scene.add(this.cueStick);

        this.resize();
    }

    /** Sizes the renderer to the host; safe to call per render. */
    resize() {
        if (this._disposed) {
            return;
        }
        const width = Math.max(280,
            this.container.clientWidth || 560);
        const height = Math.max(220,
            this.container.clientHeight || 400);
        if (width === this._width && height === this._height) {
            return;
        }
        this._width = width;
        this._height = height;
        this.renderer.setSize(width, height, false);
        this.camera.aspect = width / height;
        this.camera.updateProjectionMatrix();
    }

    _place(number, ball) {
        const mesh = this.balls.get(number);
        if (!mesh) {
            return;
        }
        if (!ball || ball.visible === false) {
            mesh.visible = false;
            this._prev.delete(number);
            return;
        }
        const { BALL_RADIUS: BR } = REPLAY_TABLE;
        const drop = clamp(finite(ball.drop), 0, 1);
        mesh.visible = true;
        // Roll: rotate about the horizontal axis perpendicular
        // to travel by distance/radius, like the live balls.
        const prev = this._prev.get(number);
        if (prev) {
            const dx = ball.x - prev.x;
            const dz = ball.z - prev.z;
            const dist = Math.hypot(dx, dz);
            if (dist > 1e-6 && drop === 0) {
                const axis = new this.THREE.Vector3(
                    dz / dist, 0, -dx / dist);
                mesh.rotateOnWorldAxis(axis, dist / BR);
            }
        }
        this._prev.set(number, { x: ball.x, z: ball.z });
        mesh.position.set(ball.x, BR - drop * BR * 2.2, ball.z);
        const scale = 1 - drop * 0.25;
        mesh.scale.set(scale, scale, scale);
    }

    /**
     * Draws one interpolated clip instant.
     * @param {object} clip - server clip spec
     * @param {number} tMs
     * @param {object} [shot] - recorded shot (dir for the cue)
     * @returns {object} the interpolated frame drawn
     */
    draw(clip, tMs, shot = null) {
        const frame = interpolateClipFrame(clip, tMs);
        if (this._disposed) {
            return frame;
        }
        this._place(0, frame.cue);
        const seen = new Set();
        for (const ball of frame.balls) {
            seen.add(ball.number);
            this._place(ball.number, ball);
        }
        for (let n = 1; n <= 15; n += 1) {
            if (!seen.has(n)) {
                this._place(n, null);
            }
        }

        // Cue stick behind the cue ball along the recorded
        // direction while aiming; it pulls back through the
        // aim phase and is gone once the ball travels.
        const dir = shot && Array.isArray(shot.dir) ? shot.dir : null;
        const aiming = frame.cue && frame.cue.visible &&
            (frame.phase === "aim" || frame.phase === "strike") &&
            dir && Number.isFinite(dir[0]) && Number.isFinite(dir[1]) &&
            Math.hypot(dir[0], dir[1]) > 1e-6;
        this.cueStick.visible = Boolean(aiming);
        if (aiming) {
            const len = Math.hypot(dir[0], dir[1]);
            const dx = dir[0] / len;
            const dz = dir[1] / len;
            const pull = frame.phase === "aim" ? 0.32 : 0.1;
            const back = REPLAY_TABLE.BALL_RADIUS + pull;
            this.cueStick.position.set(
                frame.cue.x - dx * back,
                REPLAY_TABLE.BALL_RADIUS + 0.05,
                frame.cue.z - dz * back);
            // Group +Z (tip -> butt) points back along -dir.
            this.cueStick.rotation.y = Math.atan2(-dx, -dz);
        }

        this.renderer.render(this.scene, this.camera);
        return frame;
    }

    /** Releases the WebGL context and every geometry/material. */
    dispose() {
        if (this._disposed) {
            return;
        }
        this._disposed = true;
        this.scene.traverse((node) => {
            if (node.geometry) {
                node.geometry.dispose();
            }
            const materials = Array.isArray(node.material)
                ? node.material : [node.material];
            for (const material of materials) {
                if (material) {
                    // Ball textures are cached/shared with the
                    // live game; never dispose the map itself.
                    material.dispose();
                }
            }
        });
        this.renderer.dispose();
        if (typeof this.renderer.forceContextLoss === "function") {
            this.renderer.forceContextLoss();
        }
        const canvas = this.renderer.domElement;
        if (canvas && canvas.parentNode) {
            canvas.parentNode.removeChild(canvas);
        }
    }
}
