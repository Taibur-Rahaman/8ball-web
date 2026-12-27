// ============================================================
// VIEWPORT
// ============================================================
//
// The single authority for "how big is the play area, and which
// way up is the device".
//
// ---- WHY THIS IS A SEPARATE, PURE MODULE ----
// This logic used to live inside Pool3D._measureViewport(). That
// made it untestable: Pool3D builds a WebGLRenderer in its
// constructor, so it cannot be instantiated in Node, and the
// only assertions possible were about the SOURCE TEXT of the
// function rather than what it computes. Three attempted fixes
// to the mobile rotation bug all passed their tests and all
// failed on the device, because no test ever fed the function a
// portrait geometry and checked the number that came out.
//
// Everything here takes its inputs as arguments. No globals, no
// DOM lookups, no `window`. That means OrientationPipelineTest
// can drive it with real iPhone geometries - 390x844, 844x390,
// 428x926, 926x428 - and assert the actual results.
//
// Behaviour is deliberately UNCHANGED from the previous inline
// version. This commit makes it observable, not different.

/**
 * Measures the usable play area.
 *
 * ---- WHY THREE SOURCES ----
 * They disagree on iOS Safari, and the disagreement is the whole
 * problem:
 *
 *   container rect  - what CSS gave the element. With height:100%
 *                     this is the LAYOUT viewport, which does not
 *                     shrink for the URL bar.
 *   visualViewport  - what is actually on screen right now.
 *   window.inner*   - lags behind during a rotation.
 *
 * The rect is preferred because it is what the canvas is stretched
 * to, then clamped DOWN to visualViewport when the two disagree by
 * more than a rounding error. Clamping up is never correct: a
 * larger visualViewport happens on desktop when zoomed out, and
 * the canvas should stay inside its container.
 *
 * @param {object} sources
 * @param {object} [sources.rect] - container.getBoundingClientRect()
 * @param {number} [sources.clientWidth]
 * @param {number} [sources.clientHeight]
 * @param {number} [sources.innerWidth]
 * @param {number} [sources.innerHeight]
 * @param {object} [sources.visualViewport] - {width, height}
 * @returns {{width: number, height: number, source: string}}
 */
export function measureViewport(sources = {}) {

    const {
        rect = null,
        clientWidth = 0,
        clientHeight = 0,
        innerWidth = 0,
        innerHeight = 0,
        visualViewport = null
    } = sources;

    let source = "rect";

    let width = rect && rect.width > 0 ? rect.width : 0;
    let height = rect && rect.height > 0 ? rect.height : 0;

    // Step450B whole-app rotation: the container's bounding
    // rect is the PHYSICAL shape; its layout (client) size is
    // the rotated app shape the renderer must use.
    if (sources.rotated && clientWidth > 0 && clientHeight > 0) {
        return {
            width: clientWidth,
            height: clientHeight,
            source: "client-rotated"
        };
    }

    if (width <= 0 || height <= 0) {
        source = "client";
        width = clientWidth > 0 ? clientWidth : 0;
        height = clientHeight > 0 ? clientHeight : 0;
    }

    if (width <= 0 || height <= 0) {
        source = "window";
        width = innerWidth;
        height = innerHeight;
    }

    const vv = visualViewport;

    if (vv && vv.height > 0 && height - vv.height > 1) {
        height = vv.height;
        source += "+vv";
    }

    if (vv && vv.width > 0 && width - vv.width > 1) {
        width = vv.width;
        if (!source.endsWith("+vv")) {
            source += "+vv";
        }
    }

    return { width, height, source };

}

/**
 * True when a measurement is usable.
 *
 * A rotation can deliver a frame with a zero dimension while the
 * browser is between layouts. Sizing a renderer to it produces an
 * aspect of 0 or Infinity and a blank table.
 */
export function isUsableSize(size) {

    return Boolean(size) &&
        Number.isFinite(size.width) &&
        Number.isFinite(size.height) &&
        size.width >= 1 &&
        size.height >= 1;

}

/**
 * THE authoritative orientation.
 *
 * ---- WHY NOT JUST matchMedia ----
 * During a rotation Safari can report the media query flipped
 * while innerWidth/innerHeight still describe the old shape, so
 * the HUD and the canvas can briefly disagree - the exact "HUD
 * thinks landscape, canvas thinks portrait" split that has to be
 * impossible.
 *
 * The MEASURED geometry wins, because it is the same number the
 * renderer and camera are about to use. matchMedia is recorded
 * for diagnosis, not for the decision.
 *
 * @param {{width: number, height: number}} size
 * @returns {"landscape"|"portrait"}
 */
export function orientationOf(size) {

    if (!isUsableSize(size)) {
        return "portrait";
    }

    return size.width >= size.height ? "landscape" : "portrait";

}

/** Aspect ratio, guarded against a zero divisor. */
export function aspectOf(size) {

    if (!isUsableSize(size)) {
        return 1;
    }

    return size.width / size.height;

}

/**
 * A complete, self-consistent viewport snapshot.
 *
 * One call produces the size, the orientation and the aspect, so
 * the renderer, the camera and the HUD cannot be handed values
 * measured at different moments.
 */
export function snapshotViewport(sources = {}) {

    const size = measureViewport(sources);

    return {
        width: size.width,
        height: size.height,
        source: size.source,
        usable: isUsableSize(size),
        orientation: orientationOf(size),
        aspect: aspectOf(size)
    };

}
