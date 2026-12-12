import * as THREE from "three";

// ============================================================
// BALL TEXTURES
// ============================================================
//
// Procedural equirectangular textures for a full 16-ball set:
// solid colours, circumferential stripes and numbers, drawn to
// canvas. Nothing downloaded.
//
// Why a texture rather than geometry: SphereGeometry's UVs are
// equirectangular (u = longitude, v = latitude), so a horizontal
// band in texture space becomes a band around the ball's
// equator, and it follows the curvature exactly with no seam to
// hide. More importantly the number and the stripe end up on the
// SAME surface, so both rotate with the rigid body for free -
// there is nothing to keep facing the camera and nothing to
// animate separately.
//
// Guarded by `typeof document`: PoolBall is constructed in the
// headless physics tests, where there is no DOM. Without the
// guard those tests crash. In Node every ball falls back to a
// flat colour, which is irrelevant there.

const HAS_DOM = typeof document !== "undefined";

// Rich but not neon - saturated plastic under a lamp, not UI
// primary colours.
export const BALL_COLORS = Object.freeze({
    1: "#e8b923",  // yellow
    2: "#1b4f9c",  // blue
    3: "#c8202e",  // red
    4: "#5b2a86",  // purple
    5: "#e8730c",  // orange
    6: "#1b7a3f",  // green
    7: "#7b2d26",  // maroon
    8: "#0e0e0e",  // black
    9: "#e8b923",
    10: "#1b4f9c",
    11: "#c8202e",
    12: "#5b2a86",
    13: "#e8730c",
    14: "#1b7a3f",
    15: "#7b2d26"
});

export const CUE_BALL_COLOR = "#f7f4ea";

/** The cue ball's dot: its red, and how far it reaches from its centre, in radians. */
export const CUE_DOT_COLOR = "#c8102e";
export const CUE_DOT_ANGLE = 0.44;

// Slightly off-white: real phenolic resin is never paper white,
// and pure white blows out under the overhead lamp.
const BASE_WHITE = "#f4f1e4";

const WIDTH = 512;
const HEIGHT = 256;

// Stripe covers roughly the middle 58% of the ball's height,
// matching a real striped ball.
const STRIPE_TOP = 0.21;
const STRIPE_BOTTOM = 0.79;

const cache = new Map();

function drawNumberCircle(ctx, cx, cy, number, radius) {

    // White disc the number sits in.
    ctx.fillStyle = "#faf8f0";
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();

    // Faint edge so the disc reads as printed rather than cut
    // out of the colour.
    ctx.strokeStyle = "rgba(0,0,0,0.10)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = "#141414";
    ctx.font = `bold ${Math.round(radius * 1.25)}px ` +
        `Arial, Helvetica, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    // Slight optical lift - text centred on the glyph box sits
    // low to the eye.
    ctx.fillText(String(number), cx, cy + radius * 0.04);

}

/**
 * @param {number} number - 0 for the cue ball, 1-15 otherwise
 * @param {boolean} striped
 */
function createBallCanvas(number, striped) {

    const canvas = document.createElement("canvas");

    canvas.width = WIDTH;
    canvas.height = HEIGHT;

    const ctx = canvas.getContext("2d");

    const colour = BALL_COLORS[number];

    if (number === 0) {

        ctx.fillStyle = CUE_BALL_COLOR;
        ctx.fillRect(0, 0, WIDTH, HEIGHT);

        // ---- ONE RED DOT (2026-12-08, the owner's request) ----
        //
        // A plain white ball hides its own spin: with side, follow
        // or draw on it, it looked exactly like one sliding. So it
        // carries a single red dot, on top when the ball is set down
        // - the lobby's own picture of the cue ball. (It first had
        // six, as a training ball does; the owner asked for exactly
        // one.) When the ball turns the dot goes round with it, so
        // it is out of sight while it is underneath.
        //
        // The texture wraps the ball as a map wraps a globe: across
        // is the way round, down is top to bottom. A round dot at
        // the top is therefore a full-width band along the top edge.
        const reach = CUE_DOT_ANGLE / Math.PI * HEIGHT;

        ctx.fillStyle = CUE_DOT_COLOR;
        ctx.fillRect(0, 0, WIDTH, reach);

        return canvas;

    }

    if (striped) {

        ctx.fillStyle = BASE_WHITE;
        ctx.fillRect(0, 0, WIDTH, HEIGHT);

        ctx.fillStyle = colour;

        ctx.fillRect(
            0,
            HEIGHT * STRIPE_TOP,
            WIDTH,
            HEIGHT * (STRIPE_BOTTOM - STRIPE_TOP)
        );

    } else {

        ctx.fillStyle = colour;
        ctx.fillRect(0, 0, WIDTH, HEIGHT);

    }

    // Two number discs on opposite sides, on the equator where
    // equirectangular distortion is at its lowest so they stay
    // circular.
    const radius = HEIGHT * 0.155;

    drawNumberCircle(ctx, WIDTH * 0.25, HEIGHT * 0.5, number, radius);
    drawNumberCircle(ctx, WIDTH * 0.75, HEIGHT * 0.5, number, radius);

    return canvas;

}

/**
 * Cached per (number, striped). Balls of the same number share
 * one texture.
 */
export function getBallTexture(number, striped) {

    if (!HAS_DOM) {
        return null;
    }

    const key = `${number}:${striped ? 1 : 0}`;

    if (cache.has(key)) {
        return cache.get(key);
    }

    const texture = new THREE.CanvasTexture(
        createBallCanvas(number, striped)
    );

    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;

    // No wrapping needed - the sphere consumes the full 0..1 UV
    // range exactly once.
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;

    cache.set(key, texture);

    return texture;

}

/** Fallback colour for the headless path. */
export function getBallHexColor(number, striped) {

    if (number === 0) {
        return new THREE.Color(CUE_BALL_COLOR).getHex();
    }

    return new THREE.Color(
        striped ? BASE_WHITE : BALL_COLORS[number]
    ).getHex();

}

export function disposeBallTextures() {

    for (const texture of cache.values()) {
        texture.dispose();
    }

    cache.clear();

}
