import { cuePalette, cueStyle, DEFAULT_CUE_SKIN } from "./cuePalettes.js";

// ============================================================
// PAINTING A CUE (2026-12-08, the second pass)
// ============================================================
//
// The owner asked for the cues to look more premium. The first
// painting was flat bands of colour; this one is built the way a
// cue maker builds one:
//
//   figured wood     grain streaks and the cross-wise shimmer of
//                    curly maple, on the shaft and the forearm
//   points           four long and four short, each in a stack of
//                    veneers, with a pearl spear set in the long ones
//   ring work        polished metal rings either side of a row of
//                    inlaid blocks, above and below the wrap
//   the wrap         Irish linen (two-tone twist), stitched leather,
//                    or carbon weave
//   the butt sleeve  notched diamonds with pearl centres, and dots
//   joint and cap    turned metal, shaded light to dark
//
// One function paints every skin: the colours come from the skin's
// palette and three choices (wrap, shaft, points) from its style
// (cuePalettes.js). Everything is drawn from a fixed seed, so a
// skin looks the same on every screen and every time.
//
// Looks only. No import from the game, and nothing here is read by
// it. No three.js either: the shop draws with this too.

/** Where each part starts along the cue, 0 = butt, 1 = tip. */
export const CUE_SECTIONS = Object.freeze({
    CAP: 0.012,
    BUTT_RING: 0.022,
    SLEEVE_END: 0.095,
    SLEEVE_RING: 0.104,
    WRAP_END: 0.325,
    WRAP_RING: 0.345,
    POINTS_END: 0.515,
    JOINT_END: 0.54,
    FERRULE: 0.958,
    TIP: 0.988
});

/** The painting's size. Tall and narrow: it wraps round the stick. */
export const CUE_TEXTURE = Object.freeze({ WIDTH: 256, HEIGHT: 4096 });

/**
 * Paints one cue, butt at the bottom, tip at the top.
 *
 * @param {Document} [doc]
 * @param {object} [palette] - cuePalette(id)
 * @param {object} [style] - cueStyle(id)
 * @returns {HTMLCanvasElement|null} null where there is no canvas
 */
export function paintCueTexture(
    doc = typeof document !== "undefined" ? document : null,
    palette = cuePalette(DEFAULT_CUE_SKIN),
    style = cueStyle(DEFAULT_CUE_SKIN)
) {

    const C = palette;

    if (!doc || typeof doc.createElement !== "function") {
        return null;
    }

    const W = CUE_TEXTURE.WIDTH;
    const H = CUE_TEXTURE.HEIGHT;
    const canvas = doc.createElement("canvas");
    canvas.width = W;
    canvas.height = H;

    const g = canvas.getContext && canvas.getContext("2d");

    if (!g) {
        return null;
    }

    const S = CUE_SECTIONS;
    // v = 0 (butt) is the bottom row of the canvas.
    const y = (v) => Math.round(H * (1 - v));
    const can = (method) => typeof g[method] === "function";

    // The same "random" numbers every time.
    let seed = 20261208;
    const rnd = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
    };

    const band = (from, to, color) => {
        g.fillStyle = color;
        g.fillRect(0, y(to), W, y(from) - y(to));
    };

    /** Lengthwise streaks of grain between two heights. */
    const grain = (from, to, color, count, strength) => {
        const top = y(to);
        const tall = y(from) - top;
        g.fillStyle = color;
        for (let i = 0; i < count; i += 1) {
            const length = tall * (0.15 + rnd() * 0.6);
            g.globalAlpha = strength * (0.3 + rnd() * 0.7);
            g.fillRect(Math.floor(rnd() * W), top + rnd() * (tall - length),
                1 + Math.floor(rnd() * 2), length);
        }
        g.globalAlpha = 1;
    };

    /** The cross-wise shimmer of figured wood. */
    const curl = (from, to, color, strength) => {
        const bottom = y(from);
        g.fillStyle = color;
        for (let row = y(to); row < bottom;) {
            const tall = 5 + Math.floor(rnd() * 14);
            g.globalAlpha = strength * (0.35 + rnd() * 0.65);
            g.fillRect(0, row, W, Math.min(tall, bottom - row));
            row += tall + 8 + Math.floor(rnd() * 26);
        }
        g.globalAlpha = 1;
    };

    /** A turned metal band: dark edges, a bright line off-centre. */
    const metal = (from, to, base, light, dark) => {
        const top = y(to);
        const tall = y(from) - top;
        if (can("createLinearGradient")) {
            const shade = g.createLinearGradient(0, top, 0, top + tall);
            shade.addColorStop(0, dark);
            shade.addColorStop(0.3, light);
            shade.addColorStop(0.55, base);
            shade.addColorStop(1, dark);
            g.fillStyle = shade;
            g.fillRect(0, top, W, tall);
        } else {
            band(from, to, base);
        }
        // named once flat as well, so the colour is there for a
        // canvas without gradients and for the tests
        g.fillStyle = base;
        g.fillRect(0, top + Math.floor(tall * 0.55), W, Math.max(1, Math.floor(tall * 0.12)));
    };

    /** A closed shape, drawn three times so it wraps across the seam. */
    const shape = (color, trace) => {
        g.fillStyle = color;
        for (const shift of [-W, 0, W]) {
            g.beginPath();
            trace(shift);
            g.closePath();
            g.fill();
        }
    };

    const diamondAt = (cx, cy, half, height, color) => shape(color, (shift) => {
        g.moveTo(cx + shift, cy - height);
        g.lineTo(cx + half + shift, cy);
        g.lineTo(cx + shift, cy + height);
        g.lineTo(cx - half + shift, cy);
    });

    /** Mother-of-pearl: the pearl colour with a tinted facet. */
    const pearlDiamond = (cx, cy, half, height) => {
        diamondAt(cx, cy, half, height, C.pearl);
        shape(C.pearlTint, (shift) => {
            g.moveTo(cx + shift, cy - height);
            g.lineTo(cx + half + shift, cy);
            g.lineTo(cx + shift, cy);
        });
    };

    // ---------------------------------------------------------
    // the shaft
    // ---------------------------------------------------------
    band(S.JOINT_END, S.FERRULE, C.shaft);

    if (style.shaft === "carbon") {
        // a twill weave: short slanted marks, row on row
        g.fillStyle = C.shaftGrain;
        const step = 10;
        for (let row = y(S.FERRULE), n = 0; row < y(S.JOINT_END); row += step, n += 1) {
            g.globalAlpha = 0.55;
            for (let x = (n % 4) * 5; x < W; x += 20) {
                g.fillRect(x, row, 10, step - 3);
            }
        }
        g.globalAlpha = 1;
    } else {
        grain(S.JOINT_END, S.FERRULE, C.shaftGrain, 150, 0.3);
        curl(S.JOINT_END, S.FERRULE, C.shaftLight, 0.1);
    }

    // ---------------------------------------------------------
    // ferrule and tip
    // ---------------------------------------------------------
    metal(S.FERRULE, S.TIP, C.ferrule, C.pearl, C.ferruleShade);
    band(S.TIP, 1, C.tip);
    band(S.TIP, S.TIP + 0.002, C.tipBase);

    // ---------------------------------------------------------
    // the joint
    // ---------------------------------------------------------
    metal(S.POINTS_END, S.JOINT_END, C.joint, C.jointLight, C.jointShade);
    band(S.POINTS_END, S.POINTS_END + 0.003, C.jointLine);
    band(S.JOINT_END - 0.003, S.JOINT_END, C.jointLine);
    band(S.POINTS_END + 0.011, S.POINTS_END + 0.0135, C.jointLine);

    // ---------------------------------------------------------
    // the forearm, and its points
    // ---------------------------------------------------------
    band(S.WRAP_RING, S.POINTS_END, C.forearm);
    grain(S.WRAP_RING, S.POINTS_END, C.forearmGrain, 90, 0.35);
    curl(S.WRAP_RING, S.POINTS_END, C.forearmLight, 0.12);

    const base = y(S.WRAP_RING);

    /** One point: `half` wide at the wrap, its tip at height `apex`. */
    const point = (cx, half, apex, color) => shape(color, (shift) => {

        const tip = y(apex);
        const x = cx + shift;

        g.moveTo(x - half, base);

        if (style.points === "flame" && can("bezierCurveTo")) {
            // a tongue of flame: each side swings out, then in
            const rise = base - tip;
            g.bezierCurveTo(x - half * 1.5, base - rise * 0.35,
                x + half * 0.5, base - rise * 0.6, x - half * 0.15, tip);
            g.bezierCurveTo(x + half * 0.9, base - rise * 0.55,
                x + half * 0.3, base - rise * 0.3, x + half, base);
        } else if (style.points === "bolt") {
            // a lightning bolt: the tip kicks sideways twice
            const rise = base - tip;
            g.lineTo(x - half * 0.1, base - rise * 0.45);
            g.lineTo(x - half * 0.7, base - rise * 0.5);
            g.lineTo(x + half * 0.2, tip);
            g.lineTo(x + half * 0.35, base - rise * 0.58);
            g.lineTo(x + half * 0.95, base - rise * 0.52);
            g.lineTo(x + half, base);
        } else {
            g.lineTo(x, tip);
            g.lineTo(x + half, base);
        }

    });

    const forearm = S.POINTS_END - S.WRAP_RING;
    const veneers = [C.pointOuter, C.veneer, C.pointMid, C.pointInner];

    for (let k = 0; k < 4; k += 1) {

        // four short points first, between the long ones
        const between = (k + 1) * (W / 4);
        veneers.forEach((color, i) => {
            point(between, W / 12 - i * 3.5,
                S.WRAP_RING + forearm * (0.52 - i * 0.07), color);
        });

    }

    for (let k = 0; k < 4; k += 1) {

        const cx = (k + 0.5) * (W / 4);

        veneers.forEach((color, i) => {
            point(cx, W / 8 - i * 5,
                S.WRAP_RING + forearm * (0.93 - i * 0.085), color);
        });

        // a pearl spear set in each long point
        pearlDiamond(cx, base - (base - y(S.POINTS_END)) * 0.2, 5, 44);

    }

    // ---------------------------------------------------------
    // ring work: metal, a row of inlaid blocks, metal
    // ---------------------------------------------------------
    const ringWork = (from, to) => {

        const part = (to - from) / 5;

        metal(from, from + part, C.ring, C.ringLight, C.ringShade);
        band(from + part, to - part, C.ringGap);
        metal(to - part, to, C.ring, C.ringLight, C.ringShade);

        // the blocks, sixteen round the stick
        g.fillStyle = C.ringInlay;
        const top = y(to - part * 1.6);
        const tall = y(from + part * 1.6) - top;
        for (let i = 0; i < 16; i += 1) {
            g.fillRect(i * (W / 16) + 3, top, W / 16 - 6, tall);
        }

    };

    ringWork(S.WRAP_END, S.WRAP_RING);

    // ---------------------------------------------------------
    // the wrap
    // ---------------------------------------------------------
    band(S.SLEEVE_RING, S.WRAP_END, C.wrap);

    if (style.wrap === "leather") {
        // soft mottling, and one stitched seam down the back
        grain(S.SLEEVE_RING, S.WRAP_END, C.wrapFleck, 60, 0.25);
        curl(S.SLEEVE_RING, S.WRAP_END, C.wrapFleck, 0.1);
        g.fillStyle = C.wrapStitch;
        for (let row = y(S.WRAP_END) + 6; row < y(S.SLEEVE_RING) - 6; row += 14) {
            g.fillRect(W / 2 - 5, row, 3, 8);
            g.fillRect(W / 2 + 2, row + 7, 3, 8);
        }
    } else if (style.wrap === "carbon") {
        g.fillStyle = C.wrapFleck;
        for (let row = y(S.WRAP_END), n = 0; row < y(S.SLEEVE_RING); row += 8, n += 1) {
            for (let x = (n % 2) * 8; x < W; x += 16) {
                g.fillRect(x, row, 8, 6);
            }
        }
    } else {
        // Irish linen: fine cord wound round, every other turn flecked
        for (let row = y(S.WRAP_END), n = 0; row < y(S.SLEEVE_RING); row += 4, n += 1) {
            g.fillStyle = n % 2 === 0 ? C.wrapFleck : C.wrapStitch;
            g.globalAlpha = n % 2 === 0 ? 0.9 : 0.55;
            for (let x = (n * 5) % 12; x < W; x += 12) {
                g.fillRect(x, row, n % 2 === 0 ? 5 : 3, 2);
            }
        }
        g.globalAlpha = 1;
    }

    ringWork(S.SLEEVE_END, S.SLEEVE_RING);

    // ---------------------------------------------------------
    // the butt sleeve
    // ---------------------------------------------------------
    band(S.BUTT_RING, S.SLEEVE_END, C.sleeve);
    grain(S.BUTT_RING, S.SLEEVE_END, C.sleeveGrain, 40, 0.35);

    const middle = (y(S.BUTT_RING) + y(S.SLEEVE_END)) / 2;
    const reach = (y(S.BUTT_RING) - y(S.SLEEVE_END)) * 0.4;

    for (let k = 0; k < 4; k += 1) {

        const cx = (k + 0.5) * (W / 4);

        // a notched diamond: edge, body, pearl heart
        diamondAt(cx, middle, 20, reach, C.diamondEdge);
        diamondAt(cx, middle, 14, reach * 0.8, C.diamond);
        pearlDiamond(cx, middle, 7, reach * 0.42);

        // and a small pearl diamond between each pair
        pearlDiamond((k + 1) * (W / 4), middle, 4, reach * 0.3);

    }

    // ---------------------------------------------------------
    // the cap
    // ---------------------------------------------------------
    metal(S.CAP, S.BUTT_RING, C.ring, C.ringLight, C.ringShade);
    band(0, S.CAP, C.cap);

    return canvas;

}

/**
 * A cue lying on its side, tip to the right, for the shop: the same
 * painting as on the table, tapered, lacquered and lit.
 *
 * @param {Document} doc
 * @param {string} skinId
 * @param {object} [options]
 * @param {number} [options.width]
 * @param {number} [options.height]
 * @param {number} [options.from] - the stretch of the cue to show, 0 = butt
 * @param {number} [options.to]
 * @returns {HTMLCanvasElement|null}
 */
export function paintCuePreview(doc, skinId, options = {}) {

    const { width = 960, height = 56, from = 0, to = 1 } = options;

    const texture = paintCueTexture(doc, cuePalette(skinId), cueStyle(skinId));

    if (!texture) {
        return null;
    }

    const canvas = doc.createElement("canvas");
    canvas.width = width;
    canvas.height = height;

    const g = canvas.getContext("2d");

    if (!g) {
        return null;
    }

    const mid = height / 2;
    // half-thickness at a point along the whole cue
    const taper = (v) => 0.96 - 0.56 * Math.min(1, Math.max(0, (v - 0.3) / 0.7));
    const half = (t) => mid * taper(from + (to - from) * t);

    // Step463: soft contact shadow under the cue render
    if (typeof g.ellipse === "function") {
        g.save();
        g.globalAlpha = 0.35;
        g.fillStyle = "#000000";
        g.beginPath();
        g.ellipse(width / 2, height * 0.88, width * 0.46,
            Math.max(2, height * 0.09), 0, 0, Math.PI * 2);
        g.fill();
        g.restore();
    }
    g.save();
    g.beginPath();
    g.moveTo(0, mid - half(0));
    for (let i = 1; i <= 24; i += 1) {
        g.lineTo(width * i / 24, mid - half(i / 24));
    }
    for (let i = 24; i >= 0; i -= 1) {
        g.lineTo(width * i / 24, mid + half(i / 24));
    }
    g.closePath();
    g.clip();

    // The painting runs butt (bottom) to tip (top): turn it on its
    // side. Half of the way round is what an eye sees of a stick.
    const sy = texture.height * (1 - to);
    const sh = texture.height * (to - from);

    g.translate(width, 0);
    g.rotate(Math.PI / 2);
    g.drawImage(texture, texture.width / 4, sy, texture.width / 2, sh, 0, 0, height, width);
    g.setTransform(1, 0, 0, 1, 0, 0);

    // lacquer: a hard highlight near the top, deep shade underneath
    const shade = g.createLinearGradient(0, 0, 0, height);
    shade.addColorStop(0, "rgba(0, 0, 0, 0.35)");
    shade.addColorStop(0.16, "rgba(255, 255, 255, 0.10)");
    shade.addColorStop(0.27, "rgba(255, 255, 255, 0.55)");
    shade.addColorStop(0.36, "rgba(255, 255, 255, 0.06)");
    shade.addColorStop(0.62, "rgba(0, 0, 0, 0.08)");
    shade.addColorStop(1, "rgba(0, 0, 0, 0.62)");
    g.fillStyle = shade;
    g.fillRect(0, 0, width, height);
    // Step463: lacquer specular streak along the shaft
    g.globalAlpha = 0.5;
    g.fillStyle = "#ffffff";
    g.fillRect(width * 0.06, height * 0.30, width * 0.82,
        Math.max(1, height * 0.045));
    g.globalAlpha = 1;
    g.restore();

    return canvas;

}
