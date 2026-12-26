// ============================================================
// THE CUE'S LOOK (2026-12-08)
// ============================================================
//
// The owner asked for a more beautiful cue stick. The cue that
// CueController3D builds is plain: a tan stick with a brown sleeve.
// This dresses it as a proper two-piece cue, seen from above:
//
//   butt cap - gold ring - ebony sleeve with lime diamonds - ring -
//   black linen wrap - triple ring - forearm with four long points
//   (ebony, edged in gold and lime) - steel joint - pale maple shaft
//   with a fine grain - ivory ferrule - blue chalked tip
//
// It is also a little thicker (x1.3 across), closer to a real cue
// beside a real ball, so the detail reads on a phone.
//
// Looks only, and from outside: CueController3D is not edited (it
// sits inside the physics digest's scope). The skin hides the
// controller's own meshes and adds one of its own to the same
// group, so it follows every aim, pull-back and strike for free.
// The tip ends exactly where the controller's did (y = length), so
// the gap to the ball is unchanged. The server never builds this.

import * as THREE from "three";

import { cuePalette, cueStyle, DEFAULT_CUE_SKIN } from "./cuePalettes.js";
import { qualityClearcoat } from "../core/qualityLadder.js";
import { CUE_SECTIONS, paintCueTexture, paintCuePreview } from "./cuePainting.js";

// The painting itself lives in cuePainting.js (no three.js, so the
// shop can draw with it too); these names stay importable from here.
export { CUE_SECTIONS, paintCueTexture, paintCuePreview };

/** How much thicker than the controller's cue, across. */
export const CUE_SKIN_THICKNESS = 1.3;


/** The radius at a point along the cue (0 butt .. 1 tip), in units of the controller's radii. */
function radiusAt(v, dims) {

    const { butt, grip, shaft, ferrule } = dims;
    const lerp = (a, b, t) => a + (b - a) * Math.max(0, Math.min(1, t));

    if (v < 0.02) {
        return butt;
    }

    if (v < 0.06) {
        return lerp(butt, grip, (v - 0.02) / 0.04);
    }

    if (v < 0.33) {
        return grip;
    }

    if (v < 0.54) {
        return lerp(grip, shaft * 1.22, (v - 0.33) / 0.21);
    }

    if (v < 0.80) {
        return lerp(shaft * 1.22, shaft, (v - 0.54) / 0.26);
    }

    return lerp(shaft, ferrule, (v - 0.80) / 0.16);

}

export default class CueSkin {

    /**
     * @param {import("../gameplay/CueController3D.js").default} cue
     * @param {object} [options]
     * @param {number} [options.length] - the cue's length
     * @param {{butt:number, grip:number, shaft:number, ferrule:number}} [options.radii]
     * @param {Document} [options.document]
     */
    constructor(cue, options = {}) {

        this.cue = cue;
        this.hidden = [];
        this.mesh = null;
        this.texture = null;

        const group = cue && cue.group;

        if (!group) {
            return;
        }

        const L = options.length || 3.5;
        const k = CUE_SKIN_THICKNESS;
        const base = options.radii ||
            { butt: 0.055, grip: 0.050, shaft: 0.030, ferrule: 0.026 };
        const dims = {
            butt: base.butt * k, grip: base.grip * k,
            shaft: base.shaft * k, ferrule: base.ferrule * k
        };

        // Evenly spaced along the length, so the texture's "along"
        // maps straight onto the stick (a lathe's v follows the
        // profile's points, not its distance).
        const STEPS = 64;
        const profile = [];

        for (let i = 0; i <= STEPS; i += 1) {
            const v = i / STEPS;
            // closed at both ends: the cap is flat, the tip slightly domed
            const r = i === 0 ? 0.0001
                : i === STEPS ? dims.ferrule * 0.55
                    : radiusAt(v, dims);
            profile.push(new THREE.Vector2(r, v * L));
        }

        const geometry = new THREE.LatheGeometry(profile, 28);

        this.document = options.document;
        this.skinId = typeof options.skinId === "string"
            ? options.skinId : DEFAULT_CUE_SKIN;

        /** Every skin painted so far, by id. */
        this.textures = new Map();

        this.texture = this._paint(this.skinId);

        if (this.texture) {
            this.textures.set(this.skinId, this.texture);
        }

        /**
         * Optional: () => the skin id the cue should wear now. Asked
         * as the cue is drawn, so whoever's turn it is in an online
         * match, the stick is theirs without a timer or a second loop.
         */
        this.skinFor = typeof options.skinFor === "function"
            ? options.skinFor : null;

        // Lacquered (2026-12-08): a clear coat over the painting, so
        // the room's lights run along the stick as on a finished cue.
        // Step420C (Sir issue 10): butt fade - alpha ramps from
        // 0.35 at the butt (v=0) to full by a quarter along, so a
        // butt near the screen edge reads as fading out, not cut.
        const alphaData = new Uint8Array(64 * 4);
        for (let i = 0; i < 64; i += 1) {
            const v = i / 63;
            const a = Math.round(255 * (v >= 0.25 ? 1 : 0.35 + 0.65 * (v / 0.25)));
            alphaData.set([a, a, a, 255], i * 4);
        }
        const alphaMap = new THREE.DataTexture(alphaData, 1, 64);
        alphaMap.needsUpdate = true;
        this.alphaMap = alphaMap;

        const material = new THREE.MeshPhysicalMaterial({
            color: this.texture ? 0xffffff : 0xecd2a0,
            map: this.texture,
            alphaMap,
            transparent: true,
            roughness: 0.38,
            metalness: 0.05,
            // Current quality rung's clearcoat (Wave 9).
            clearcoat: qualityClearcoat(),
            clearcoatRoughness: 0.12
        });

        // The controller's own stick steps aside (kept, not removed:
        // the controller still owns and disposes it).
        for (const child of group.children.slice()) {
            if (child.visible !== false) {
                child.visible = false;
                this.hidden.push(child);
            }
        }

        this.mesh = new THREE.Mesh(geometry, material);
        this.mesh.name = "cue-skin";
        this.mesh.castShadow = true;
        group.add(this.mesh);

        // three.js calls this just before it draws the mesh; a change
        // of skin made here shows from the next frame.
        this.mesh.onBeforeRender = () => {

            if (!this.skinFor) {
                return;
            }

            try {
                this.setSkin(this.skinFor());
            } catch {
                // a look is never worth a frame
            }

        };

    }

    /** A texture of the cue in one skin's colours, or null without a canvas. */
    _paint(skinId) {

        const canvas = paintCueTexture(this.document, cuePalette(skinId), cueStyle(skinId));

        if (!canvas) {
            return null;
        }

        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.wrapS = THREE.RepeatWrapping;
        texture.anisotropy = 8;

        return texture;

    }

    /**
     * Repaints the cue in another skin. Looks only; the mesh, its
     * size and its place do not change.
     *
     * @param {string} skinId - a key of CUE_PALETTES; anything else is the free cue
     * @returns {boolean} whether the cue was repainted
     */
    setSkin(skinId) {

        const id = typeof skinId === "string" ? skinId : DEFAULT_CUE_SKIN;

        if (!this.mesh || id === this.skinId) {
            this.skinId = id;
            return false;
        }

        // Painted once and kept: in an online match the cue changes
        // hands every turn, and a painting is some thousand strokes.
        let texture = this.textures.get(id) || null;

        if (!texture) {
            texture = this._paint(id);
            if (texture) {
                this.textures.set(id, texture);
            }
        }

        this.skinId = id;

        if (!texture) {
            return false;
        }

        this.texture = texture;
        this.mesh.material.map = texture;
        this.mesh.material.needsUpdate = true;

        return true;

    }

    dispose() {

        if (this.mesh) {
            if (this.mesh.parent) {
                this.mesh.parent.remove(this.mesh);
            }
            this.mesh.geometry.dispose();
            this.mesh.material.dispose();
            this.mesh = null;
        }

        for (const texture of this.textures.values()) {
            texture.dispose();
        }

        this.textures.clear();
        this.texture = null;

        for (const child of this.hidden) {
            child.visible = true;
        }

        this.hidden = [];

    }

}
