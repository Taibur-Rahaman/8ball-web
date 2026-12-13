import * as THREE from "three";

import { TABLE } from "../table/PoolTable.js";
import { BALL_RADIUS } from "../physics/PhysicsConstants.js";

// ============================================================
// AIM GUIDE SKIN (ARENA, 2026-12) - presentation only
// ============================================================
//
// GameplayPortrait draws the aim as a solid white line from the cue
// ball to a white ring where it meets the object ball, then the
// object ball's direction as a lime dashed line.
//
// ---- NO LINE INTO THE POCKET (2026-12-07) ----
// The object line used to run all the way into the pocket it was
// heading for, with a lime ring lighting up in that pocket. Every
// pot was confirmed before the cue moved, which made the game too
// easy - the owner's call. The line is now a short stub of fixed
// length: it shows which way the struck ball leaves and never
// says whether that is into a pocket. It is the same length
// whether or not a pocket lies ahead, so it gives nothing away,
// and there is no pocket ring at all.
//
// AimController3D lives inside the physics text scope (the gameplay
// directory that scripts/physics-digest.mjs hashes), so its file is
// not touched. This dresses the guides it already builds: their
// colours and widths, the dash, and the stub's length, all from the
// prediction AimController3D has already made. Nothing here
// predicts, decides or moves a ball.

const LIME = 0xc6ff5a;

// The board's dash, 5 on 4 off, in its units (264 to the play width).
const DASH = 9 * (TABLE.PLAY_WIDTH / 264);

/** The object ball's direction stub: three ball widths, always. */
export const OBJECT_STUB_LENGTH = 6 * BALL_RADIUS;

// The board's stroke widths over the guide cylinders' own radii.
const TRAVEL_WIDTH = 0.0145 / 0.012;
const OBJECT_WIDTH = 0.016 / 0.009;

/** A one-dash stripe for the object line's alpha. */
function createDashTexture() {

    if (typeof document === "undefined") {
        return null;
    }

    // A test's stand-in document may hand back a canvas that cannot
    // draw; the guide then simply stays solid.
    const canvas = document.createElement("canvas");
    const ctx = canvas && typeof canvas.getContext === "function"
        ? canvas.getContext("2d")
        : null;

    if (!ctx) {
        return null;
    }

    canvas.width = 4;
    canvas.height = 36;

    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, 4, 36);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, 4, 20);

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.NearestFilter;

    return texture;

}

export default class AimGuideSkin {

    /**
     * @param {import("../gameplay/AimController3D.js").default} aim
     */
    constructor(aim) {

        this.aim = aim;
        this.dash = createDashTexture();

        const set = (mesh, color, opacity) => {
            if (!mesh || !mesh.material) {
                return;
            }
            mesh.material.color.setHex(color);
            mesh.material.opacity = opacity;
            mesh.material.needsUpdate = true;
        };

        set(aim.line, 0xffffff, 0.9);
        set(aim.ghost, 0xffffff, 0.12);
        set(aim.contactRing, 0xffffff, 0.95);
        set(aim.objectLine, LIME, 0.85);

        // WS6: the cue ball's departure, in its own colour so it
        // cannot be read as the object ball's path, and the
        // pocket ring in the same lime as the object line.
        set(aim.cueAfterLine, 0x9fd8ff, 0.75);
        set(aim.pocketRing, LIME, 0.9);

        if (aim.objectLine && aim.objectLine.material && this.dash) {
            aim.objectLine.material.alphaMap = this.dash;
            aim.objectLine.material.needsUpdate = true;
        }

    }

    /** Call right after AimController3D.updateGuides(). */
    update() {

        const aim = this.aim;

        if (!aim || !aim.visible) {
            return;
        }

        if (aim.line) {
            aim.line.scale.x = TRAVEL_WIDTH;
            aim.line.scale.y = TRAVEL_WIDTH;
        }

        const ball = aim.prediction && aim.prediction.ball;

        if (!ball || !aim.objectLine) {
            return;
        }

        // A fixed stub, never stretched to a pocket - see the note
        // at the top of the file.
        aim.objectLine.scale.set(
            OBJECT_WIDTH, OBJECT_WIDTH, OBJECT_STUB_LENGTH);

        if (this.dash) {
            this.dash.repeat.set(1, OBJECT_STUB_LENGTH / DASH);
        }

    }

    dispose() {

        if (this.dash) {
            this.dash.dispose();
            this.dash = null;
        }

    }

}
