import * as THREE from "three";

import { BALL_RADIUS } from "../physics/PhysicsConstants.js";
import { TABLE, TABLE_VISUAL } from "../table/PoolTable.js";
import BallShadows from "./BallShadows.js";

// ============================================================
// BALL RETURN - the rack the potted balls roll into (2026-12-07)
// ============================================================
//
// The owner asked for a rack that keeps the potted balls: once a
// ball drops it should come out into the rack, roll along it until
// it stops against the balls already there, and be heard rolling
// the whole way. Seeing the first version - a wooden channel set
// beside the table - he asked for it to be under the table instead,
// and to look better.
//
// ---- WHAT IT LOOKS LIKE ----
//
// Part of the table (Step480, Claude table picture: the table
// rect includes a strip for potted balls, cloth not centred):
// a slider trough sunk into the long side rail (+X - right
// side in portrait, top rail in landscape), cabinet wood,
// fifteen balls long. In Safari portrait the trough rides an
// integrated cabinet apron fitted into the empty side strip
// (GameplayCamera.returnApron), so balls roll down the side
// and collect in view, never cut off under the cards.
//
// A potted ball runs under the table for a moment (UNDER_NEAR..FAR,
// longer from the far pockets), comes out from under the table's
// edge at one end of the trough - turning out of a curve that starts
// under the timber - rolls along it, slowing, and stops against the
// ball before it, or the far end, with a small knock back. The first
// ball potted rolls the whole length; the last only a ball's width.
//
// The foot end is where there is room on every screen: the left of
// the table on a landscape screen, the top on a phone held upright.
// So that the balls rest where nothing covers them, the way in is at
// the top in landscape and at the left in portrait: on an upright
// screen the rack is mirrored along the table's end, and its balls
// with it.
//
// ---- DISPLAY ONLY ----
//
// It reads the table's pocketed set and the balls still dropping
// (PocketController.animating), and draws COPIES of the potted
// balls' meshes. It never touches a ball, a body, the rules or the
// network, and the server never builds one. Whatever the table says
// is potted is what the rack holds:
//
//   - a ball seen dropping, then potted       rolls in, with sound
//   - a ball potted without being seen drop   (a restored match, a
//     spectator joining) is simply there, silently
//   - a ball no longer potted (a new rack, a  leaves the rack, and
//     correction)                              the rest close up
//
// The cue ball never comes here: it goes back on the table.
//
// ---- THE SOUND ----
//
// When a ball comes out it asks the sound engine for a roll as long
// as its trip should take (rackRoll), and when it actually stops it
// ends that roll (rackEnd) and plays the knock (rackClick: a soft
// ball-on-ball against the ball before it, a dull thump against the
// far end). So the rolling lasts exactly until the ball stops, even
// on a slow frame.
//
// ---- WHEN IT MOVES ----
//
// On the scene's onBeforeRender, chained after any hook already
// there, as PoolRack does for the ball shadows: the rack is moved in
// the frame it is drawn. Nothing here can throw into the render.

export const BALL_RETURN = Object.freeze({
    // Balls it holds: every object ball.
    SLOTS: 15,

    // Air at the far end, and across the trough each side of a ball.
    END_GAP: 0.012,
    SIDE_PLAY: 0.02,

    // The trough's wall, seen from above, on its open side.
    WALL: 0.075,

    // Step480: ball line on the long side rail, inset from
    // the cushion nose (x = PLAY_WIDTH/2 + RAIL_INSET).
    RAIL_INSET: 0.32,
    // Channel half-width across the rail (wall each side).
    CHANNEL_HALF: 0.24,

    // Heights: trough floor sunk into the rail top, channel lip
    // at the rail surface (0.338). Ball centre FLOOR_Y+R, top
    // half of every collected ball glossy above the rail.
    FLOOR_Y: 0.17,
    LEDGE_TOP: 0.345,

    // How far the ledge reaches in under the timber past its edge,
    // and past the trough at each end.
    LEDGE_UNDER: 0.14,
    LEDGE_PAST: 0.12,

    // The curve a ball comes out along, from under the table into the
    // trough: its radius.
    TURN: 0.16, // Step468 emerge beside corner pocket, clear of cushion

    // The table's shade across the ledge: how far it reaches out
    // from the edge, and how dark it is at the edge.
    SHADE: 0.34,
    SHADE_ALPHA: 0, // Step468 on top rail: no shade over collected balls

    // Trough centre along the table length, off centre toward
    // the collecting end so the entry curve clears the corner
    // pocket at the rack end.
    SHIFT: 0.15,

    // Seconds under the table, from the drop to the way out: from a
    // foot pocket, and from a head pocket at the far end.
    UNDER_NEAR: 0.35,
    UNDER_FAR: 0.85,

    // Least time between two balls coming out.
    SPACING: 0.22,

    // Its pace out, u/s, slowing by DECEL u/s/s but never below
    // MIN_SPEED: the trough runs slightly downhill.
    SPEED: 3.0,
    DECEL: 0.6,
    MIN_SPEED: 1.2,

    // The knock back when it stops: share of its speed, at most
    // RECOIL_MAX, out and back in RECOIL_TIME seconds.
    RECOIL: 0.012,
    RECOIL_MAX: 0.035,
    RECOIL_TIME: 0.16
});

const R = BALL_RADIUS;

const clamp01 = (v) => Math.max(0, Math.min(1, v));

/** A rounded rectangle centred on (cx, cy), in the XY plane. */
function roundedRect(path, halfLength, halfDepth, radius, cx = 0, cy = 0) {

    const r = Math.max(0.001, Math.min(radius, halfDepth, halfLength));
    const x0 = cx - halfLength;
    const x1 = cx + halfLength;
    const y0 = cy - halfDepth;
    const y1 = cy + halfDepth;

    path.moveTo(x0 + r, y0);
    path.lineTo(x1 - r, y0);
    path.absarc(x1 - r, y0 + r, r, -Math.PI / 2, 0, false);
    path.lineTo(x1, y1 - r);
    path.absarc(x1 - r, y1 - r, r, 0, Math.PI / 2, false);
    path.lineTo(x0 + r, y1);
    path.absarc(x0 + r, y1 - r, r, Math.PI / 2, Math.PI, false);
    path.lineTo(x0, y0 + r);
    path.absarc(x0 + r, y0 + r, r, Math.PI, Math.PI * 1.5, false);

    return path;

}

/**
 * Lays an extruded shape flat, from y = bottom up to y = top. The
 * shape's +y becomes the rack's -w (away from the table).
 */
function flatSolid(shape, bottom, top, bevel = 0) {

    const geometry = new THREE.ExtrudeGeometry(shape, {
        depth: Math.max(0.001, top - bottom - 2 * bevel),
        bevelEnabled: bevel > 0,
        bevelThickness: bevel,
        bevelSize: bevel,
        bevelSegments: 2,
        curveSegments: 16
    });

    geometry.rotateX(-Math.PI / 2);
    geometry.translate(0, bottom + bevel, 0);

    return geometry;

}

let sharedShade = null;

/**
 * The table's shade: black, darkest along one long edge (v = 0, the
 * table's side) and gone at the other, faded at both ends. Built
 * from bytes, so it builds in Node too.
 */
function shadeTexture() {

    if (sharedShade) {
        return sharedShade;
    }

    const w = 64;
    const h = 32;
    const data = new Uint8Array(w * h * 4);

    for (let y = 0; y < h; y += 1) {
        const v = y / (h - 1);
        const across = Math.pow(1 - v, 1.6);
        for (let x = 0; x < w; x += 1) {
            const u = x / (w - 1);
            const along = Math.min(1, Math.min(u, 1 - u) / 0.06);
            const i = (y * w + x) * 4;
            data[i] = 0;
            data[i + 1] = 0;
            data[i + 2] = 0;
            data[i + 3] = Math.round(255 * BALL_RETURN.SHADE_ALPHA * across * along);
        }
    }

    const texture = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    sharedShade = texture;

    return texture;

}

const _axis = new THREE.Vector3();
const _turn = new THREE.Quaternion();

/** Turns a ball's mesh as if it had rolled (dx, dz) on a floor. */
function rollMesh(mesh, dx, dz, radius) {

    const distance = Math.hypot(dx, dz);

    if (distance < 1e-7 || !mesh) {
        return;
    }

    // Rolling without slipping: the axis is up x direction.
    _axis.set(dz / distance, 0, -dx / distance);
    _turn.setFromAxisAngle(_axis, distance / radius);
    mesh.quaternion.premultiply(_turn);

}

function fallbackMaterials() {

    return {
        cabinetWood: new THREE.MeshStandardMaterial({ color: 0x43160f, roughness: 0.38 }),
        pocketLeather: new THREE.MeshStandardMaterial({ color: 0x1b1310, roughness: 0.8 })
    };

}

export default class BallReturn {

    /**
     * @param {object} options
     * @param {THREE.Scene} options.scene
     * @param {object} options.gameplay - reads gameplay.pockets
     *   (pocketed, animating) and gameplay.gameplayCamera.isPortrait
     * @param {object} [options.materials] - the table's materials
     *   (cabinetWood, pocketLeather), shared so a venue's colours
     *   reach the rack too
     * @param {object} [options.sound] - rackRoll/rackEnd/rackClick
     * @param {boolean} [options.hook=true] - move on the scene's
     *   onBeforeRender; tests call update() themselves
     * @param {boolean} [options.visual=true] - draw the ledge
     *   and ball copies. Step458B: the live game passes false
     *   (the HUD tray between the profile cards is the tray;
     *   the 3D ledge only peeked half-balls over the top rail
     *   on Sir's phone). Logic and rack sounds run either way.
     * @param {Function} [options.now] - seconds
     */
    constructor({
        scene,
        gameplay,
        materials = null,
        sound = null,
        hook = true,
        visual = true,
        now = () => (typeof performance !== "undefined" ? performance.now() : Date.now()) / 1000
    } = {}) {

        this.scene = scene;
        this.gameplay = gameplay;
        this.sound = sound;
        this.visual = visual !== false;
        this.now = now;

        const C = BALL_RETURN;

        // ---- the rack's own frame ----
        //
        // s runs along the table's end, the way out at +s; w runs
        // across it, toward the table at +w, 0 on the balls' line.
        this.innerHalfDepth = R + C.SIDE_PLAY;
        this.turn = C.TURN;
        this.arcLength = Math.PI * C.TURN / 2;
        this.innerHalf = (30 * R + C.END_GAP + 0.01 + C.TURN) / 2;

        // The curve out from under the table starts at (startS, TURN)
        // and joins the straight at (straightS, 0).
        this.startS = this.innerHalf - R - 0.01;
        this.straightS = this.startS - C.TURN;
        this.farS = -this.innerHalf + R + C.END_GAP;

        // Ball line on the long side rail (outer edge
        // PLAY_WIDTH/2+RAIL_WIDTH+FRAME_WIDTH=3.0); portrait
        // apron moves it outboard into the fitted strip.
        this.edgeW = C.CHANNEL_HALF;
        this.x = TABLE.PLAY_WIDTH / 2 + C.RAIL_INSET;
        this.z = C.SHIFT;
        this.y = C.FLOOR_Y + R;
        this.portrait = false;
        this.apron = 0;

        this.group = this._build(Object.assign(fallbackMaterials(), materials || {}));
        // Local +s (entry end) -> world -Z (top in portrait,
        // left in landscape); local depth -> world X.
        this.group.rotation.y = Math.PI / 2;
        this.group.position.set(this.x, 0, this.z);
        this.group.visible = this.visual;

        if (scene) {
            scene.add(this.group);
        }

        // ---- the balls ----
        this.entries = [];
        this._byBall = new Map();
        this._dropping = new Map();
        this._lastEmerge = -Infinity;
        this._rollSeq = 0;
        this._last = null;


        // Soft shadows under the rack's balls, as under the table's,
        // on the trough's floor. BallShadows measures a ball's height
        // from its own y = 0, so it is handed each ball's height
        // above the floor and set down onto the floor.
        this._shadowSlots = Array.from({ length: C.SLOTS }, () => ({
            mesh: { position: new THREE.Vector3(), visible: false }
        }));
        this.shadows = new BallShadows(this._shadowSlots, { radius: R });
        this.shadows.mesh.name = "BallReturnShadows";
        this.shadows.mesh.position.y = C.FLOOR_Y;
        this.shadows.mesh.visible = this.visual;

        if (scene) {
            scene.add(this.shadows.mesh);
        }

        this._hook = null;
        this._failed = false;

        if (hook && scene) {
            this._hookScene(scene);
        }

    }

    // --------------------------------------------------------
    // The rack itself
    // --------------------------------------------------------

    _build(materials) {

        const C = BALL_RETURN;
        const group = new THREE.Group();
        group.name = "BallReturn";

        // The ledge: from the trough's open side to in under the
        // timber, a little past the trough at each end.
        const outW = -C.CHANNEL_HALF;
        const inW = C.CHANNEL_HALF;
        const midW = (inW + outW) / 2;
        const halfDepth = (inW - outW) / 2;
        const halfLength = this.innerHalf + C.WALL + C.LEDGE_PAST;

        // In the shape's own plane +y is -w: the trough, on w = 0,
        // sits at y = midW from the ledge's middle.
        const ledgeShape = roundedRect(new THREE.Shape(),
            halfLength, halfDepth, Math.min(0.2, halfDepth));
        ledgeShape.holes.push(roundedRect(new THREE.Path(),
            this.innerHalf, this.innerHalfDepth, this.innerHalfDepth, 0, midW));

        const ledge = new THREE.Mesh(
            flatSolid(ledgeShape, C.FLOOR_Y - 0.12, C.LEDGE_TOP, 0.014),
            materials.cabinetWood);
        ledge.position.z = midW;
        ledge.name = "BallReturnLedge";
        ledge.receiveShadow = true;
        group.add(ledge);

        // The trough's floor, lined like the pockets.
        const floorGeometry = new THREE.ShapeGeometry(roundedRect(new THREE.Shape(),
            this.innerHalf, this.innerHalfDepth, this.innerHalfDepth), 16);
        floorGeometry.rotateX(-Math.PI / 2);
        const floor = new THREE.Mesh(floorGeometry, materials.pocketLeather);
        floor.position.y = C.FLOOR_Y;
        floor.name = "BallReturnFloor";
        floor.receiveShadow = true;
        group.add(floor);

        // Integrated cabinet apron (portrait Safari strip):
        // wood pod from the rail out to the trough, shown and
        // scaled by _orient when the camera fits an apron.
        const apron = new THREE.Mesh(
            flatSolid(roundedRect(new THREE.Shape(),
                halfLength, 0.55, 0.2), C.FLOOR_Y - 0.12, C.LEDGE_TOP - 0.045, 0.014),
            materials.cabinetWood);
        apron.name = "BallReturnApron";
        apron.position.z = -0.55;
        apron.visible = false;
        apron.receiveShadow = true;
        group.add(apron);
        this.apronMesh = apron;

        // The table's shade, falling from its edge across the ledge
        // and the balls in it: drawn over them, under nothing else.
        const shadeGeometry = new THREE.PlaneGeometry(2 * halfLength, C.SHADE);
        shadeGeometry.rotateX(-Math.PI / 2);
        const shade = new THREE.Mesh(shadeGeometry, new THREE.MeshBasicMaterial({
            map: shadeTexture(),
            transparent: true,
            depthWrite: false,
            toneMapped: false
        }));
        // Its darkest edge (v = 0, the plane's +w side) on the
        // table's edge.
        shade.position.set(0, C.LEDGE_TOP + 0.012, C.CHANNEL_HALF - C.SHADE / 2);
        shade.name = "BallReturnShade";
        group.add(shade);

        this.ledgeHalfLength = halfLength;

        return group;

    }

    /** Where ball `slot` (0 = the first potted) rests, along the trough. */
    slotS(slot) {
        return this.farS + slot * 2 * R;
    }

    /** Distance along a ball's way, from under the table to slot `slot`. */
    slotU(slot) {
        return this.arcLength + (this.straightS - this.slotS(slot));
    }

    /** The point `u` along the way out, in the rack's (s, w). */
    pathAt(u) {

        if (u <= this.arcLength) {
            const angle = -u / this.turn;
            return {
                s: this.straightS + this.turn * Math.cos(angle),
                w: this.turn + this.turn * Math.sin(angle)
            };
        }

        return { s: this.straightS - (u - this.arcLength), w: 0 };

    }

    /** World z of a point `s` along the trough (entry at -Z). */
    worldZ(s) {
        return this.z - s;
    }

    // --------------------------------------------------------
    // Every frame
    // --------------------------------------------------------

    _hookScene(scene) {

        const self = this;
        const previous = scene.onBeforeRender;

        const hook = function (renderer, drawnScene, camera, target) {

            if (typeof previous === "function") {
                previous.call(this, renderer, drawnScene, camera, target);
            }

            if (self._hook === null || self._failed) {
                return;
            }

            try {
                const now = self.now();
                const dt = self._last === null ? 0 : Math.min(0.1, Math.max(0, now - self._last));
                self._last = now;
                self.update(dt, now);
                self.shadows.update(camera);
            } catch (error) {
                // Never into the render: the rack stops, the game
                // goes on.
                self._failed = true;
                console.error("[rack] stopped:", error && error.message);
            }

        };

        scene.onBeforeRender = hook;
        this._hook = { scene, previous, hook };

    }

    /**
     * One step: follow the table, then move the balls.
     *
     * @param {number} dt - seconds since the last step
     * @param {number} now - seconds, on the same clock every step
     */
    update(dt, now) {

        this._orient();
        this._sync(now);
        this._advance(dt, now);

        for (let i = 0; i < this._shadowSlots.length; i += 1) {
            const entry = this.entries[i];
            const proxy = this._shadowSlots[i].mesh;
            if (entry) {
                proxy.position.set(entry.mesh.position.x,
                    entry.mesh.position.y - BALL_RETURN.FLOOR_Y,
                    entry.mesh.position.z);
                proxy.visible = this.visual && entry.mesh.visible;
            } else {
                proxy.visible = false;
            }
        }

    }

    _orient() {

        const camera = this.gameplay && this.gameplay.gameplayCamera;
        const portrait = !!(camera && camera.isPortrait);
        const apron = portrait
            ? Math.max(0, Math.min(1.4, Number(camera.returnApron) || 0)) : 0;

        if (portrait === this.portrait && Math.abs(apron - this.apron) < 1e-9) {
            return;
        }

        this.portrait = portrait;
        this.apron = apron;
        // Trough outer edge flush with the fitted apron edge;
        // apron 0 = sunk in the side rail itself.
        this.x = TABLE.PLAY_WIDTH / 2 + BALL_RETURN.RAIL_INSET + apron;
        this.group.position.set(this.x, 0, this.z);
        if (this.apronMesh) {
            this.apronMesh.visible = apron > 0.05;
            // Pod spans rail outer edge (x=3.0) to trough:
            // local -z is toward the table.
            const depth = apron + 0.35;
            this.apronMesh.scale.z = depth / 1.1;
            this.apronMesh.position.z = -(depth / 2 - 0.1);
        }

        for (const entry of this.entries) {
            this._place(entry);
        }

    }

    _sync(now) {

        const pockets = this.gameplay && this.gameplay.pockets;

        if (!pockets) {
            return;
        }

        const pocketed = pockets.pocketed;
        const animating = pockets.animating;

        // Balls on their way into a pocket: remember which end of the
        // table they went in at.
        if (animating && typeof animating.keys === "function") {
            for (const ball of animating.keys()) {
                if (ball && !this._isCue(ball)) {
                    const p = ball.mesh && ball.mesh.position;
                    this._dropping.set(ball, p && Number.isFinite(p.z) ? p.z : 0);
                }
            }
        }

        // No longer potted - a new rack, or a correction - leaves.
        let removed = false;

        for (const entry of this.entries.slice()) {
            if (!pocketed || !pocketed.has(entry.ball)) {
                this._remove(entry);
                removed = true;
            }
        }

        if (removed) {
            this._closeUp();
        }

        // Newly potted.
        if (pocketed) {
            for (const ball of pocketed) {

                if (!ball || this._isCue(ball) || this._byBall.has(ball)) {
                    continue;
                }

                if (this.entries.length >= BALL_RETURN.SLOTS) {
                    break;
                }

                const z = this._dropping.has(ball) ? this._dropping.get(ball) : null;
                this._dropping.delete(ball);
                this._add(ball, z, now);

            }
        }

        // A drop that ended without a pot (a correction) is forgotten.
        for (const ball of this._dropping.keys()) {
            const still = animating && typeof animating.has === "function" && animating.has(ball);
            if (!still && !(pocketed && pocketed.has(ball))) {
                this._dropping.delete(ball);
            }
        }

    }

    _isCue(ball) {
        return ball.isCueBall === true || ball.number === 0;
    }

    _add(ball, dropZ, now) {

        const C = BALL_RETURN;
        const source = ball.mesh;

        if (!source || typeof source.clone !== "function") {
            return;
        }

        const mesh = source.clone();
        mesh.name = `BallReturn_${ball.number}`;
        // The lamp's shadow map does not reach out here; the soft
        // shadow under it is drawn instead.
        mesh.castShadow = false;

        const entry = {
            ball,
            mesh,
            slot: this.entries.length,
            u: 0,
            v: 0,
            state: "rest",
            emergeAt: 0,
            rollId: 0,
            recoil: null
        };

        if (dropZ !== null) {

            // Seen going in: it runs under the table, then rolls out.
            const along = clamp01((dropZ + TABLE.PLAY_LENGTH / 2) / TABLE.PLAY_LENGTH);
            const under = C.UNDER_NEAR + (C.UNDER_FAR - C.UNDER_NEAR) * along;

            entry.state = "under";
            entry.emergeAt = Math.max(now + under, this._lastEmerge + C.SPACING);
            this._lastEmerge = entry.emergeAt;
            entry.u = 0;
            mesh.visible = false;

        } else {

            // Already potted when first seen: simply there.
            entry.u = this.slotU(entry.slot);
            mesh.visible = this.visual;

        }

        this._place(entry);

        this.entries.push(entry);
        this._byBall.set(ball, entry);

        if (this.scene) {
            this.scene.add(mesh);
        }

    }

    _remove(entry) {

        if (entry.state === "rolling") {
            this._sound("rackEnd", entry.rollId);
        }

        if (entry.mesh.parent) {
            entry.mesh.parent.remove(entry.mesh);
        }

        // The clone shares the ball's geometry and material: nothing
        // of its own to free.
        const index = this.entries.indexOf(entry);

        if (index >= 0) {
            this.entries.splice(index, 1);
        }

        this._byBall.delete(entry.ball);

    }

    /** After a ball leaves, the rest move up into place. */
    _closeUp() {

        this.entries.forEach((entry, index) => {

            entry.slot = index;

            if (entry.state === "rest" || entry.state === "recoil") {
                entry.state = "rest";
                entry.recoil = null;
                this._move(entry, this.slotU(index));
            }

        });

    }

    /** Puts a ball's copy where its `u` says, without turning it. */
    _place(entry) {

        const at = this.pathAt(entry.u);
        entry.mesh.position.set(this.x - at.w, this.y, this.worldZ(at.s));

    }

    _move(entry, u) {

        const from = entry.mesh.position;
        const at = this.pathAt(u);
        const x = this.x - at.w;
        const z = this.worldZ(at.s);

        rollMesh(entry.mesh, x - from.x, z - from.z, R);
        entry.u = u;
        entry.mesh.position.set(x, this.y, z);

    }

    _advance(dt, now) {

        const C = BALL_RETURN;

        for (let i = 0; i < this.entries.length; i += 1) {

            const entry = this.entries[i];
            const ahead = i > 0 ? this.entries[i - 1] : null;
            const target = this.slotU(entry.slot);

            // Never through the ball ahead, wherever it is - rolling,
            // knocked back, or at rest.
            const behind = ahead && ahead.state !== "under" ? ahead.u - 2 * R : Infinity;

            if (entry.state === "under") {

                // Out in turn, once the way out is clear.
                if (now < entry.emergeAt || (ahead && ahead.state === "under")) {
                    continue;
                }

                entry.state = "rolling";
                entry.v = C.SPEED;
                entry.u = Math.min(0, behind);
                this._place(entry);
                entry.mesh.visible = this.visual;
                entry.rollId = ++this._rollSeq;

                this._sound("rackRoll", this.rollTime(entry.u, target), C.SPEED, entry.rollId);
                continue;

            }

            if (entry.state === "rolling") {

                entry.v = Math.max(C.MIN_SPEED, entry.v - C.DECEL * dt);

                let next = entry.u + entry.v * dt;
                const limit = Math.min(target, behind);

                if (next >= limit) {

                    next = limit;

                    if (!ahead || ahead.state !== "rolling") {

                        // Home: the knock, and the roll stops with it.
                        const speed = entry.v;
                        this._move(entry, limit);
                        entry.state = "recoil";
                        entry.recoil = {
                            t: 0,
                            amp: Math.min(C.RECOIL_MAX, C.RECOIL * speed)
                        };
                        entry.v = 0;

                        this._sound("rackEnd", entry.rollId);
                        this._sound("rackClick", speed, entry.slot > 0);
                        continue;

                    }

                    // Caught up with a ball still rolling: keep behind it.
                    entry.v = Math.min(entry.v, Math.max(C.MIN_SPEED, ahead.v));

                }

                this._move(entry, next);
                continue;

            }

            if (entry.state === "recoil") {

                entry.recoil.t += dt;
                const k = entry.recoil.t / C.RECOIL_TIME;

                if (k >= 1) {
                    entry.state = "rest";
                    entry.recoil = null;
                    this._move(entry, Math.min(target, behind));
                } else {
                    this._move(entry, Math.min(target - entry.recoil.amp * Math.sin(Math.PI * k), behind));
                }

                continue;

            }

            // At rest: in its place, unless the ball ahead is still
            // being knocked back into it.
            const place = Math.min(target, behind);

            if (Math.abs(place - entry.u) > 1e-12) {
                this._move(entry, place);
            }

        }

    }

    /** Seconds a ball takes along its way from `from` to `to` (to > from). */
    rollTime(from, to) {

        const C = BALL_RETURN;
        const h = 1 / 240;
        let u = from;
        let v = C.SPEED;
        let t = 0;

        while (u < to && t < 10) {
            v = Math.max(C.MIN_SPEED, v - C.DECEL * h);
            u += v * h;
            t += h;
        }

        return t;

    }

    _sound(name, ...args) {

        const sound = this.sound;

        if (!sound || typeof sound[name] !== "function") {
            return;
        }

        try {
            sound[name](...args);
        } catch {
            // A sound that fails must not stop the rack.
        }

    }

    /** Balls in the rack, in the order they were potted (numbers). */
    get numbers() {
        return this.entries.map((entry) => entry.ball.number);
    }

    dispose() {

        const hooked = this._hook;

        if (hooked && hooked.scene.onBeforeRender === hooked.hook) {
            hooked.scene.onBeforeRender = hooked.previous;
        }

        this._hook = null;

        for (const entry of this.entries.slice()) {
            this._remove(entry);
        }

        if (this.group.parent) {
            this.group.parent.remove(this.group);
        }

        this.group.traverse((object) => {
            if (object.isMesh && object.geometry) {
                object.geometry.dispose();
            }
        });

        this.shadows.dispose();

    }

}
