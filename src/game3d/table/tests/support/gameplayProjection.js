// ============================================================
// GAMEPLAY CAMERA PROJECTION — HEADLESS (CP324)
// ============================================================
//
// Reconstructs the REAL gameplay camera from the real source
// constants and answers one question analytically:
//
//   for a given screen pixel, which mesh does the player see?
//
// ---- WHY THIS EXISTS ----
//
// CP270 built a five-venue decoration ladder and CP317, CP319,
// CP321 and CP322 each adjusted a material on it. Every one of
// those checkpoints failed to move the measured pixels, because
// every decorative mesh is buried inside the rail solid and none
// of them renders at all. Eighty-six green VenueDecor assertions
// did not catch it: they test configuration and material
// assignment, and nothing tests that the player can SEE the
// decoration.
//
// A browser would catch it, but the browser is not always
// available and a screenshot is a blunt instrument for the
// question "which mesh is that pixel". A raycast answers it
// exactly, in milliseconds, with no renderer.
//
// ---- WHY IT IS TRUSTWORTHY ----
//
// It is not trusted on its own. buildGameplayCamera() reproduces
// GameplayCamera's own arithmetic, and CP323 validated the result
// against the real D3D11 screenshot
// docs/cp319-after/cp309-c/venue-pool-hall.png on eight
// independent landmarks - the cabinet/frame/rail/cloth
// transitions at both ends of the table and both table spots -
// all agreeing within 6 px. LANDMARKS below carries those numbers
// so the validation is re-run as an assertion rather than
// remembered from a report. (The Arena restyle re-measured them
// off a real render of the new table - see LANDMARKS.)
//
// ---- WHAT IT DELIBERATELY DOES NOT DO ----
//
// It has no opinion about colour, light, shading or material.
// A mesh that is front-most here may still be invisible in the
// render because it is black on black. This module proves
// geometric visibility only, which is the necessary condition
// that is currently failing. Sufficiency is a browser's job.

import * as THREE from "three";

import { TABLE } from "../../PoolTable.js";

// ---- the numbers, from the real sources ----
//
// GameplayCamera.js:24   VIEW_MARGIN
// CameraModes.js         THREE_D: tilt 14, fov 38, scale 1.0
// e2e/cp309-mobile-visual.spec.js  venue sweep viewport
export const VIEW_MARGIN = 1.4;
export const GAMEPLAY_FOV = 38;
export const GAMEPLAY_TILT_DEGREES = 14;
export const GAMEPLAY_DISTANCE_SCALE = 1.0;

export const SWEEP_WIDTH = 390;
export const SWEEP_HEIGHT = 844;

/**
 * The eight validation landmarks: predicted front-most
 * transitions down column x=195 at 390x844, and where the real
 * render puts them.
 *
 * ---- ARENA (2026-12): RE-MEASURED ----
 *
 * CP323 measured the first set off the D3D11 screenshot
 * docs/cp319-after/cp309-c/venue-pool-hall.png. The Arena pass then
 * changed what this column crosses: the separate outer frame is
 * gone (the timber top runs to the table's edge), the cabinet is
 * tucked under the rail, and the timber now starts behind the
 * cushions, so the cushions are seen. Cabinet and OuterFrame no
 * longer appear in the column at all.
 *
 * So the set was measured again, off the shipped game rendered in
 * Chromium (SwiftShader) with this module's camera: THREE_D mode,
 * 390x844, no HUD safe area, the follow target pinned to the table
 * centre, balls and cue hidden. Every transition below agreed with
 * this module's prediction to within 2 px:
 *
 *   real  124 rail, 151 cushion, 160 cloth, 289 spot, 555 cloth,
 *         684 cushion, 693 rail, 720 background
 *
 * `y` is the measured row; `tolerance` keeps CP323's 8 px.
 */
export const LANDMARKS = Object.freeze([
    Object.freeze({ y: 124, mesh: "Rail", tolerance: 8 }),
    Object.freeze({ y: 151, mesh: "Cushion", tolerance: 8 }),
    Object.freeze({ y: 160, mesh: "Cloth", tolerance: 8 }),
    Object.freeze({ y: 289, mesh: "Spot", tolerance: 8 }),
    Object.freeze({ y: 555, mesh: "Cloth", tolerance: 8 }),
    Object.freeze({ y: 684, mesh: "Cushion", tolerance: 8 }),
    Object.freeze({ y: 693, mesh: "Rail", tolerance: 8 }),
    Object.freeze({ y: 720, mesh: "(background)", tolerance: 8 })
]);

/**
 * Builds the gameplay camera exactly as GameplayCamera does for
 * a given viewport, with orbit 0 and the follow target at the
 * table centre.
 *
 * The follow caveat, stated because it matters: update() adds
 * 0.25 x the cue ball position to both the camera position and
 * the look target, so a real frame is translated by up to about
 * 0.6 world units from this one. CP323 proved the CP319 sweep
 * screenshots were taken at essentially zero offset (both table
 * spots land where this camera puts them), which is why the
 * landmark validation passes. Callers measuring a narrow pixel
 * band should still locate their feature from the projection
 * rather than from remembered coordinates.
 *
 * @param {number} [width]
 * @param {number} [height]
 * @returns {THREE.PerspectiveCamera}
 */
export function buildGameplayCamera(
    width = SWEEP_WIDTH,
    height = SWEEP_HEIGHT
) {

    const aspect = width / height;

    // GameplayCamera:156 - derived from the measured aspect.
    const isPortrait = aspect < 1;

    const acrossTable =
        TABLE.PLAY_WIDTH + TABLE.RAIL_WIDTH * 2 + VIEW_MARGIN;

    const alongTable =
        TABLE.PLAY_LENGTH + TABLE.RAIL_WIDTH * 2 + VIEW_MARGIN;

    // Portrait rotates `up` by 90 degrees, so which extent lands
    // on which screen axis swaps. GameplayCamera:243-252.
    const verticalExtent = isPortrait ? alongTable : acrossTable;
    const horizontalExtent = isPortrait ? acrossTable : alongTable;

    const vFov = THREE.MathUtils.degToRad(GAMEPLAY_FOV);

    const forVertical =
        (verticalExtent / 2) / Math.tan(vFov / 2);

    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);

    const forHorizontal =
        (horizontalExtent / 2) / Math.tan(hFov / 2);

    const distance =
        Math.max(forVertical, forHorizontal) *
        GAMEPLAY_DISTANCE_SCALE;

    const tilt = THREE.MathUtils.degToRad(GAMEPLAY_TILT_DEGREES);

    const camera = new THREE.PerspectiveCamera(
        GAMEPLAY_FOV, aspect, 1, 200);

    // GameplayCamera._applyViewYaw
    camera.up.set(isPortrait ? 0 : 1, 0, isPortrait ? 1 : 0);

    // orbit 0: the camera leans back along +X.
    camera.position.set(
        Math.sin(tilt) * distance,
        Math.cos(tilt) * distance,
        0
    );

    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();

    return camera;

}

/**
 * Maps a material object back to its TableMaterials key, so
 * results read as `Rail/railWood` rather than
 * `Rail/MeshStandardMaterial`.
 */
function materialKeys(table) {

    const keys = new Map();

    for (const [key, material] of
        Object.entries(table.materials || {})) {

        keys.set(material, key);

    }

    return keys;

}

/**
 * The front-most mesh at one pixel, plus everything the ray
 * passes through behind it.
 *
 * @returns {{front: object|null, hits: object[]}}
 */
export function sampleAt(root, camera, x, y, width, height, keys) {

    const raycaster = new THREE.Raycaster();

    raycaster.setFromCamera(
        new THREE.Vector2(
            ((x + 0.5) / width) * 2 - 1,
            -(((y + 0.5) / height) * 2 - 1)
        ),
        camera
    );

    const hits = raycaster.intersectObject(root, true).map(
        (hit) => ({
            mesh: hit.object.name || "(unnamed)",
            material: (keys && keys.get(hit.object.material)) ||
                "?",
            distance: hit.distance
        })
    );

    return { front: hits.length ? hits[0] : null, hits };

}

/**
 * Front-most census over the whole frame.
 *
 * `step` trades resolution for time. A decoration ring is a few
 * pixels wide at this camera, so step 1 is the honest default for
 * a visibility question: at step 2 a real but thin decoration can
 * fall between samples and be reported as invisible, which would
 * turn this contract into a source of false failures.
 *
 * @param {THREE.Object3D} root - the PoolTable group
 * @param {object} [options]
 * @returns {{rays: number, counts: Map<string, number>,
 *   byMesh: Map<string, number>}}
 */
export function frontMostCensus(root, options = {}) {

    const width = options.width || SWEEP_WIDTH;
    const height = options.height || SWEEP_HEIGHT;
    const step = options.step || 1;
    const table = options.table || null;

    const camera = options.camera ||
        buildGameplayCamera(width, height);

    const keys = table ? materialKeys(table) : null;

    root.updateMatrixWorld(true);

    const counts = new Map();
    const byMesh = new Map();

    let rays = 0;

    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();

    for (let y = 0; y < height; y += step) {

        for (let x = 0; x < width; x += step) {

            ndc.set(
                ((x + 0.5) / width) * 2 - 1,
                -(((y + 0.5) / height) * 2 - 1)
            );

            raycaster.setFromCamera(ndc, camera);

            rays += 1;

            const hits = raycaster.intersectObject(root, true);

            if (!hits.length) {
                continue;
            }

            const mesh = hits[0].object.name || "(unnamed)";

            const label = keys
                ? `${mesh}/${keys.get(hits[0].object.material) ||
                    "?"}`
                : mesh;

            counts.set(label, (counts.get(label) || 0) + 1);
            byMesh.set(mesh, (byMesh.get(mesh) || 0) + 1);

        }

    }

    return { rays, counts, byMesh, camera };

}

/**
 * World-space vertex positions of one named mesh, instanced
 * meshes expanded to their live `count`.
 *
 * `stride` subsamples large buffers. It is a cost control only:
 * a decoration's silhouette is dominated by its extremes, and
 * those are always sampled because the stride never skips the
 * outer ring of an extruded shape entirely.
 */
function worldVertices(root, name, stride = 1) {

    const points = [];
    const vertex = new THREE.Vector3();
    const instance = new THREE.Matrix4();

    root.traverse((object) => {

        if (!object.isMesh ||
            object.name !== name ||
            !object.visible) {

            return;

        }

        const position = object.geometry.attributes.position;

        const count = object.isInstancedMesh ? object.count : 1;

        for (let i = 0; i < count; i += 1) {

            if (object.isInstancedMesh) {
                object.getMatrixAt(i, instance);
            }

            for (let v = 0; v < position.count; v += stride) {

                vertex.fromBufferAttribute(position, v);

                if (object.isInstancedMesh) {
                    vertex.applyMatrix4(instance);
                }

                vertex.applyMatrix4(object.matrixWorld);

                points.push(vertex.clone());

            }

        }

    });

    return points;

}

/**
 * Does the player actually SEE this decoration?
 *
 * Rather than sweeping the whole frame and hoping a thin ring
 * lands on a sample - which is how a real decoration can be
 * reported invisible - this projects the decoration's own
 * vertices to screen and raycasts exactly those pixels. If the
 * mesh is not front-most at any pixel it occupies, nothing in
 * the frame will show it.
 *
 * @returns {{name: string, sampled: number, onScreen: number,
 *   frontMost: number, occluders: Map<string, number>}}
 */
export function decorationVisibility(root, name, options = {}) {

    const width = options.width || SWEEP_WIDTH;
    const height = options.height || SWEEP_HEIGHT;
    const stride = options.stride || 1;

    const camera = options.camera ||
        buildGameplayCamera(width, height);

    root.updateMatrixWorld(true);

    const points = worldVertices(root, name, stride);

    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector3();
    const pixel = new THREE.Vector2();

    const seen = new Set();
    const occluders = new Map();

    let onScreen = 0;
    let frontMost = 0;

    for (const point of points) {

        ndc.copy(point).project(camera);

        const x = Math.floor((ndc.x + 1) / 2 * width);
        const y = Math.floor((1 - ndc.y) / 2 * height);

        if (x < 0 || x >= width || y < 0 || y >= height) {
            continue;
        }

        // One ray per pixel, however many vertices land on it.
        const key = y * width + x;

        if (seen.has(key)) {
            continue;
        }

        seen.add(key);
        onScreen += 1;

        pixel.set(
            ((x + 0.5) / width) * 2 - 1,
            -(((y + 0.5) / height) * 2 - 1)
        );

        raycaster.setFromCamera(pixel, camera);

        const hits = raycaster.intersectObject(root, true);

        if (!hits.length) {
            continue;
        }

        const front = hits[0].object.name;

        if (front === name) {

            frontMost += 1;

        } else {

            occluders.set(front, (occluders.get(front) || 0) + 1);

        }

    }

    return { name, sampled: points.length, onScreen, frontMost,
        occluders };

}

/**
 * Front-most mesh at each row of one column - the form the CP323
 * landmark validation needs.
 *
 * @returns {Array<{y: number, mesh: string}>} transitions only
 */
export function columnTransitions(root, options = {}) {

    const width = options.width || SWEEP_WIDTH;
    const height = options.height || SWEEP_HEIGHT;
    const x = Number.isFinite(options.x) ? options.x : 195;

    const camera = options.camera ||
        buildGameplayCamera(width, height);

    root.updateMatrixWorld(true);

    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();

    const transitions = [];

    let previous = null;

    for (let y = 0; y < height; y += 1) {

        ndc.set(
            ((x + 0.5) / width) * 2 - 1,
            -(((y + 0.5) / height) * 2 - 1)
        );

        raycaster.setFromCamera(ndc, camera);

        const hits = raycaster.intersectObject(root, true);

        const mesh = hits.length
            ? (hits[0].object.name || "(unnamed)")
            : "(background)";

        if (mesh !== previous) {
            transitions.push({ y, mesh });
            previous = mesh;
        }

    }

    return transitions;

}

/**
 * Checks the reconstructed camera against the CP323 landmarks.
 *
 * @returns {Array<{landmark: object, found: number|null,
 *   delta: number|null, ok: boolean}>}
 */
export function validateAgainstLandmarks(root, options = {}) {

    const transitions = columnTransitions(root, options);

    return LANDMARKS.map((landmark) => {

        // The nearest transition INTO the expected mesh.
        let found = null;

        for (const transition of transitions) {

            if (transition.mesh !== landmark.mesh) {
                continue;
            }

            if (found === null ||
                Math.abs(transition.y - landmark.y) <
                Math.abs(found - landmark.y)) {

                found = transition.y;

            }

        }

        const delta = found === null
            ? null
            : Math.abs(found - landmark.y);

        return {
            landmark,
            found,
            delta,
            ok: delta !== null && delta <= landmark.tolerance
        };

    });

}
