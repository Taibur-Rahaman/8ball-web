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

// Vivid phenolic colours matched to the owner reference video
// (2026-12-24): royal blue, violet purple and bright green,
// not the muted UI tones used before. Stripes repeat solids.
export const BALL_COLORS = Object.freeze({
    1: "#f6b81c",  // yellow
    2: "#1648c9",  // blue
    3: "#df1b2d",  // red
    4: "#7b2ae0",  // purple
    5: "#f26a0a",  // orange
    6: "#12b45e",  // green
    7: "#862233",  // maroon
    8: "#111111",  // black
    9: "#f6b81c",
    10: "#1648c9",
    11: "#df1b2d",
    12: "#7b2ae0",
    13: "#f26a0a",
    14: "#12b45e",
    15: "#862233"
});

export const CUE_BALL_COLOR = "#f7f4ea";

/** The cue ball's dot: its red, and how far it reaches from its centre, in radians. */
export const CUE_DOT_COLOR = "#c8102e";
export const CUE_DOT_ANGLE = 0.44;

// Slightly off-white: real phenolic resin is never paper white,
// and pure white blows out under the overhead lamp.
const BASE_WHITE = "#f4f1e4";

// Step458B: 1280x640 (was 1024x512 Step452F, 2048x1024
// before that at ~128 MB GPU). At the new DPR-3 phone cap a
// ball is ~100 device px and its number disc ~48px; 1280
// gives the numeral edge >2.5 texels per screen pixel with
// aniso 16, at ~69 MB for the set with mips.
const WIDTH = 1280;
const HEIGHT = 640;
export const BALL_TEXTURE_WIDTH = WIDTH;
export const BALL_TEXTURE_HEIGHT = HEIGHT;

// Stripe band in texture v. v is polar angle / PI, so the band
// edge sits at y = cos(v * PI) on the ball: v 0.30..0.70 puts
// the edges at y = +/-0.588R, i.e. white caps of about 21% of
// the diameter top and bottom and a 59% colour band - the
// proportions in the owner reference video. (The old 0.21..0.79
// left caps of only ~10% projected, far too thin.)
export const STRIPE_TOP = 0.30;
export const STRIPE_BOTTOM = 0.70;

// Number disc radius as a fraction of texture height.
// Step488: 0.16 -> 0.185 (Sir: numbers bigger). Spherical
// cap ~33.3 degrees, projecting to about 55% of the ball
// diameter (was 48%); still inside the stripe band (disc
// top y = 0.549R < 0.588R stripe edge).
export const NUMBER_DISC_RADIUS_FRACTION = 0.185;

/** Step488: numeral font size as a multiple of disc radius. */
export const NUMERAL_SINGLE_FACTOR = 1.58;
export const NUMERAL_DOUBLE_FACTOR = 1.34;

// Step420B issue 11: Big ball numbers preference. ON (the
// design default) keeps the reference disc above; OFF
// shrinks disc + numeral for players who prefer plain balls.
let bigBallNumbers = true;
export function setBigBallNumbers(on) {
    const next = on !== false;
    const changed = next !== bigBallNumbers;
    bigBallNumbers = next;
    return changed;
}
export function bigBallNumbersOn() { return bigBallNumbers; }

const cache = new Map();

function drawNumberCircle(ctx, cx, cy, number, radius) {

    // White disc the number sits in. Near-pure white, as in the
    // reference; it is printed ON the ball, so it turns with
    // the rigid body and is foreshortened at the limb - never
    // kept facing the camera.
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();

    // Faint edge so the disc reads as printed rather than cut
    // out of the colour.
    ctx.strokeStyle = "rgba(0,0,0,0.10)";
    ctx.lineWidth = Math.max(1.5, radius * 0.02);
    ctx.stroke();

    const label = String(number);
    const twoDigit = label.length > 1;

    ctx.fillStyle = "#101010";
    // Bold condensed numerals, as in the reference: one digit
    // fills the disc height, two digits fill its width.
    // Step488 numeral bigger with the disc: 1.42 -> 1.58
    // single, 1.18 -> 1.34 two-digit (condensed digit ~0.45em
    // wide, so two digits span ~1.21r of the 2r disc; cap
    // height ~0.7em keeps the glyph inside the disc).
    ctx.font = `800 ${Math.round(radius * (twoDigit
        ? NUMERAL_DOUBLE_FACTOR : NUMERAL_SINGLE_FACTOR))}px ` +
        `"Barlow Condensed", "Arial Narrow", Arial, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    // Slight optical lift - text centred on the glyph box sits
    // low to the eye.
    ctx.fillText(label, cx, cy + radius * 0.02);

    // 6 and 9 carry an underline so they cannot be read as
    // each other when the ball has rolled half a turn.
    if (number === 6 || number === 9) {
        const w = radius * 0.58;
        ctx.fillRect(
            cx - w / 2,
            cy + radius * 0.68,
            w,
            Math.max(2, radius * 0.07)
        );
    }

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

    // Number discs on the equator, where equirectangular
    // distortion is at its lowest so they stay circular.
    // Step506 defect12: practice balls read as numberless
    // whenever the two opposite discs had rolled to the
    // sides/underneath. Four discs at quarter turns keep a
    // number facing the camera/top at any resting roll
    // around the vertical, like the reference set.
    const radius = HEIGHT * NUMBER_DISC_RADIUS_FRACTION *
        (bigBallNumbers ? 1 : 0.72);

    for (const u of [0, 0.25, 0.5, 0.75]) {
        drawNumberCircle(ctx, WIDTH * u, HEIGHT * 0.5,
            number, radius);
        if (u === 0) {
            // Seam wrap: the u=0 disc is half on each edge.
            drawNumberCircle(ctx, WIDTH, HEIGHT * 0.5,
                number, radius);
        }
    }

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

    const key = `${number}:${striped ? 1 : 0}:` +
        `${bigBallNumbers ? "big" : "small"}`;

    if (cache.has(key)) {
        return cache.get(key);
    }

    const texture = new THREE.CanvasTexture(
        createBallCanvas(number, striped)
    );

    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 16;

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

/** Step458B: drop cached textures so the next getBallTexture
 * redraws - used when the Barlow Condensed webfont lands
 * after the first balls were drawn in a fallback face. */
export function clearBallTextureCache() {
    disposeBallTextures();
}

export function disposeBallTextures() {

    for (const texture of cache.values()) {
        texture.dispose();
    }

    cache.clear();

}
