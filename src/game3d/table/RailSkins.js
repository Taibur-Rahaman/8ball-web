import * as THREE from "three";

// ============================================================
// RAIL SKINS - every venue's rail, designed
// ============================================================
//
// 2026-12-07: "design different design on rail in different venue.
// when entry fee increase board will be more premium."
//
// Until now a venue changed the rail's COLOUR: one neutral grain
// map, tinted per venue. Sixteen tints of the same plank. This
// paints each venue its own rail - its own material and its own
// inlay - and the ladder climbs with the stake:
//
//    1  London      plain oak, mitred at the corners
//    2  Sydney      pale driftwood ash, one dark pinstripe
//    4  Lisbon      honey teak, a row of blue-and-white tiles
//    8  Tokyo       vermilion lacquer, gold-edged seigaiha waves
//   16  Las Vegas   black lacquer, two neon tubes that glow
//   32  Jakarta     dark teak cracked with glowing embers
//   64  Toronto     maple, a two-tone herringbone parquet band
//  128  Cairo       cedar, a gold stepped frieze, turquoise, lapis
//  256  Dubai       ebony, a gold eight-point-star lattice
//  512  Shanghai    rosewood, gold fretwork with jade
//   1K  Paris       burl walnut, gold quatrefoils, rose centres
//   2K  Rio         jacaranda, a carnival mosaic with gold
//   4K  Istanbul    burl walnut, Iznik tiles in gold frames
//   8K  Venice      black lacquer, gold damask scrolls, crimson
//  16K  Monaco      carbon fibre, platinum racing stripes
//  32K  Manhattan   gold-veined black marble, Art Deco gold
//
// Wood and plain at the bottom, lacquer and inlay in the middle,
// real metal inlay from Dubai up, precious materials at the top.
// The designs themselves are data, in TableEnvironmentConfig
// (`railDesign`), where every per-venue visual lives; this file
// only knows how to paint them.
//
// ---- HOW IT REACHES THE RAIL ----
//
// The rail is one extruded shape (PoolTable._buildRails), and
// three's ExtrudeGeometry gives its top face UVs equal to the
// shape's own coordinates: world x, and minus world z. A texture
// painted in TABLE coordinates therefore lands where it was
// painted once its repeat is one over the table's size and its
// offset one half (see skinTransform). The whole footprint is
// painted; only the band under the timber is ever seen.
//
// ---- THREE LAYERS ----
//
//   colour    the design (the material's map)
//   surface   G = roughness, B = metalness - three reads the two
//             maps from those channels, so one texture is both.
//             Inlaid gold is real metal and catches the lamp the
//             way the brass caps beside it do; lacquer shines;
//             wood stays satin.
//   glow      light the rail gives off - neon, embers - as the
//             emissive map; black everywhere else
//
// The surface and glow layers are painted at half resolution:
// they have no fine detail of their own.
//
// ---- LEGIBILITY ----
//
// Each design's base colour is the design's HUE at the luminance
// the venue's existing `wood.rail` tint gave the old rail (the
// tint times the neutral grain's average). The ladder the venue
// test enforces - rails darkening as the stake rises, never into
// the room - therefore still holds; what changes is everything on
// top of it.
//
// ---- DETERMINISTIC ----
//
// Seeded from the venue's id, never Math.random: both players see
// the same grain and the same embers, and a venue looks the same
// in every screenshot.
//
// ---- NO DOM, NO SKIN ----
//
// Headless (the server, unit tests) there is no canvas, and
// createRailSkin() returns null: the table keeps its plain tinted
// grain, as before. Nothing here reaches physics, money or rules.

export const RAIL_SKIN = Object.freeze({
    // Colour layer resolution, pixels per world unit. The rail's
    // inner field is 0.13 units across: 17 pixels at 128.
    PX_PER_UNIT: 128,
    // Surface and glow layers.
    LAYER_PX_PER_UNIT: 64,
    // The old neutral grain map's average, in luminance: a painted
    // base this much darker than the venue's rail tint renders as
    // bright as the tinted grain did.
    BASE_SHARE: 0.85,
    // Skins kept ready: the one on the table and the one prepared
    // for the next match.
    CACHE: 2
});

export const RAIL_BASES = Object.freeze([
    "grain", "burl", "lacquer", "carbon", "marble"
]);

export const RAIL_MOTIFS = Object.freeze([
    "none", "pinstripe", "azulejo", "seigaiha", "neon", "embers",
    "herringbone", "frieze", "khatam", "fretwork", "quatrefoil",
    "mosaic", "iznik", "damask", "racing", "deco"
]);

const HAS_DOM = typeof document !== "undefined" &&
    typeof document.createElement === "function";

// ------------------------------------------------------------
// Colour
// ------------------------------------------------------------

/** Luminance of 0xRRGGBB, 0..1 - TableEnvironmentConfigTest's. */
export function luminance(hex) {

    const r = ((hex >> 16) & 0xff) / 255;
    const g = ((hex >> 8) & 0xff) / 255;
    const b = (hex & 0xff) / 255;

    return 0.2126 * r + 0.7152 * g + 0.0722 * b;

}

/**
 * `hex`'s hue at luminance `target`: every channel scaled by one
 * factor, a few passes so channels that clip at 255 hand their
 * share to the others.
 */
export function atLuminance(hex, target) {

    let r = (hex >> 16) & 0xff;
    let g = (hex >> 8) & 0xff;
    let b = hex & 0xff;

    if (r + g + b === 0) {
        r = g = b = 1;
    }

    for (let pass = 0; pass < 6; pass += 1) {

        const now = luminance((r << 16) | (g << 8) | b) ||
            1 / 255;

        const k = target / now;

        r = Math.min(255, r * k);
        g = Math.min(255, g * k);
        b = Math.min(255, b * k);

        if (Math.abs(k - 1) < 0.002) {
            break;
        }

    }

    return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b);

}

/** Mixes two 0xRRGGBB colours, t from a (0) to b (1). */
function mix(a, b, t) {

    const ch = (shift) => Math.round(
        ((a >> shift) & 0xff) * (1 - t) + ((b >> shift) & 0xff) * t);

    return (ch(16) << 16) | (ch(8) << 8) | ch(0);

}

function css(hex, alpha = 1) {

    const r = (hex >> 16) & 0xff;
    const g = (hex >> 8) & 0xff;
    const b = hex & 0xff;

    return alpha >= 1
        ? `rgb(${r},${g},${b})`
        : `rgba(${r},${g},${b},${alpha})`;

}

/** Surface-layer colour: G roughness, B metalness. */
function surface(roughness, metalness) {

    const g = Math.round(255 * Math.min(1, Math.max(0, roughness)));
    const b = Math.round(255 * Math.min(1, Math.max(0, metalness)));

    return `rgb(255,${g},${b})`;

}

/**
 * The base colour a design paints: its hue at the luminance the
 * venue's rail tint gave the old grain.
 */
export function baseColour(design, railTint) {

    return atLuminance(
        design.hue,
        luminance(railTint) * RAIL_SKIN.BASE_SHARE * (design.tone ?? 1));

}

// ------------------------------------------------------------
// Seeded random
// ------------------------------------------------------------

/** FNV-1a of a string, for a seed. */
function hash(text) {

    let h = 0x811c9dc5;

    for (let i = 0; i < text.length; i += 1) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }

    return h >>> 0;

}

/** mulberry32: small, fast, and the same on every engine. */
export function seededRandom(seed) {

    let a = (typeof seed === "string" ? hash(seed) : seed) >>> 0;

    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

}

// ------------------------------------------------------------
// Where the rail is
// ------------------------------------------------------------

/**
 * The four rail sides, each with its own frame: `s` runs along the
 * side, `t` inward from the table's outer edge. Walking them in
 * this order goes round the table one way, so a motif reads the
 * same from the cloth on every side.
 *
 * `toWorld(s, t)` gives world {x, z}; `matrix(P)` the canvas
 * transform that draws (s, t) in units onto a canvas of P pixels
 * per unit whose (0, 0) is world (-frameX, -frameZ).
 */
export function railSides(layout) {

    const X = layout.frameX;
    const Z = layout.frameZ;

    return [
        {
            name: "north",
            half: X,
            toWorld: (s, t) => ({ x: s, z: -Z + t }),
            matrix: (P) => [P, 0, 0, P, P * X, 0]
        },
        {
            name: "east",
            half: Z,
            toWorld: (s, t) => ({ x: X - t, z: s }),
            matrix: (P) => [0, P, -P, 0, 2 * P * X, P * Z]
        },
        {
            name: "south",
            half: X,
            toWorld: (s, t) => ({ x: -s, z: Z - t }),
            matrix: (P) => [-P, 0, 0, -P, P * X, 2 * P * Z]
        },
        {
            name: "west",
            half: Z,
            toWorld: (s, t) => ({ x: -X + t, z: -s }),
            matrix: (P) => [0, -P, P, 0, 0, P * Z]
        }
    ];

}

/**
 * The stretches of one side where a band from t0 to t1 runs clear
 * of every pocket's rim and of the corner mitres, as [s0, s1]
 * pairs. A motif is drawn only inside these, so it ends cleanly
 * short of a pocket instead of being cut by it.
 */
export function clearRuns(layout, side, t0, t1, margin = 0.03) {

    const step = 0.005;
    const runs = [];
    const probes = [t0, (t0 + t1) / 2, t1];

    let start = null;

    const free = (s) => {

        if (Math.abs(s) > side.half - t1 - margin) {
            return false;
        }

        for (const t of probes) {

            const p = side.toWorld(s, t);

            for (const rim of layout.rims) {

                const dx = (p.x - rim.x) / (rim.rx + margin);
                const dz = (p.z - rim.z) / (rim.rz + margin);

                if (dx * dx + dz * dz <= 1) {
                    return false;
                }

            }

        }

        return true;

    };

    for (let s = -side.half; s <= side.half + 1e-9; s += step) {

        if (free(s)) {
            if (start === null) {
                start = s;
            }
        } else if (start !== null) {
            if (s - step - start > 0.12) {
                runs.push([start, s - step]);
            }
            start = null;
        }

    }

    if (start !== null && side.half - start > 0.12) {
        runs.push([start, side.half]);
    }

    return runs;

}

// ------------------------------------------------------------
// The pen: one drawing, three layers
// ------------------------------------------------------------

/**
 * Draws a path on the colour layer and, where the design says so,
 * the matching shape on the surface layer (metal, gloss) and the
 * glow layer - each at its own resolution, through the side's
 * transform.
 */
function makePen(layers, side) {

    const each = (fn) => {
        for (const layer of layers) {
            const m = side.matrix(layer.P);
            layer.ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
            fn(layer);
        }
    };

    /**
     * @param {(ctx) => void} build - adds sub-paths, in units
     * @param {object} o
     *   fill / stroke    0xRRGGBB on the colour layer
     *   width            stroke width, units
     *   alpha            colour-layer opacity
     *   metal            true: real metal on the surface layer
     *   rough            surface roughness for this shape
     *   glow             0xRRGGBB light given off
     *   glowWidth        the glow's stroke width, units
     *   glowBlur         its softness, units
     */
    const draw = (build, o = {}) => {

        each((layer) => {

            const ctx = layer.ctx;

            let fill = null;
            let stroke = null;
            let width = o.width || 0;
            let blur = 0;

            if (layer.kind === "colour") {
                fill = o.fill !== undefined ? css(o.fill, o.alpha ?? 1) : null;
                stroke = o.stroke !== undefined ? css(o.stroke, o.alpha ?? 1) : null;
            } else if (layer.kind === "surface") {
                if (o.metal || o.rough !== undefined) {
                    // Metal may shine; nothing else may get glossier
                    // than satin, or it mirrors the overhead lamps
                    // into the overhead camera and washes out.
                    const style = o.metal
                        ? surface(Math.max(0.24, o.rough ?? 0.3), 1)
                        : surface(Math.max(0.55, o.rough ?? 0.6), 0.02);
                    fill = o.fill !== undefined ? style : null;
                    stroke = o.stroke !== undefined ? style : null;
                }
            } else if (layer.kind === "glow") {
                if (o.glow !== undefined) {
                    const style = css(o.glow);
                    fill = o.fill !== undefined ? style : null;
                    stroke = o.stroke !== undefined || o.glowWidth
                        ? style : null;
                    width = o.glowWidth || width;
                    blur = (o.glowBlur || 0) * layer.P;
                }
            }

            if (!fill && !stroke) {
                return;
            }

            ctx.save();

            if (blur > 0) {
                ctx.shadowColor = stroke || fill;
                ctx.shadowBlur = blur;
            }

            ctx.lineCap = o.cap || "butt";
            ctx.lineJoin = o.join || "miter";
            ctx.beginPath();
            build(ctx);

            if (fill) {
                ctx.fillStyle = fill;
                ctx.fill();
            }

            if (stroke && width > 0) {
                ctx.strokeStyle = stroke;
                ctx.lineWidth = width;
                ctx.stroke();
            }

            ctx.restore();

        });

    };

    return { draw, side };

}

// Path helpers, all in (s, t) units.
const rect = (s0, t0, s1, t1) => (ctx) => ctx.rect(s0, t0, s1 - s0, t1 - t0);

const circle = (s, t, r) => (ctx) => {
    ctx.moveTo(s + r, t);
    ctx.arc(s, t, r, 0, Math.PI * 2);
};

const poly = (points, close = true) => (ctx) => {
    points.forEach(([s, t], i) => (i === 0 ? ctx.moveTo(s, t) : ctx.lineTo(s, t)));
    if (close) {
        ctx.closePath();
    }
};

/** Repeats a motif of length `unit` along [s0, s1], centred. */
function along(run, unit, fn) {

    const [s0, s1] = run;
    const count = Math.floor((s1 - s0) / unit);
    const start = (s0 + s1) / 2 - (count * unit) / 2;

    for (let i = 0; i < count; i += 1) {
        fn(start + i * unit, i);
    }

}

// ------------------------------------------------------------
// Bases: the rail's material, per side, mitred at the corners
// ------------------------------------------------------------

function clipToSide(layers, side, band) {

    for (const layer of layers) {

        const m = side.matrix(layer.P);
        const ctx = layer.ctx;

        ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
        ctx.beginPath();
        // The side's trapezoid: the outer edge full length, the
        // inner edge shorter by the band at each end - a 45-degree
        // mitre at every corner, as a real frame is joined.
        ctx.moveTo(-side.half - 0.01, -0.02);
        ctx.lineTo(side.half + 0.01, -0.02);
        ctx.lineTo(side.half - band - 0.01, band + 0.05);
        ctx.lineTo(-side.half + band + 0.01, band + 0.05);
        ctx.closePath();
        ctx.clip();

    }

}

const BASES = {

    /** Timber: grain along the side, a little figure, pores. */
    grain(pen, base, design, rng, band) {

        const half = pen.side.half;
        const dark = mix(base, 0x000000, 0.45);
        const light = mix(base, 0xffffff, 0.22);
        const contrast = design.grain ?? 0.5;

        // Ribbon figure: soft broad bands along the board.
        if (design.figure) {
            for (let i = 0; i < 5; i += 1) {
                const t = rng() * band;
                const w = 0.02 + rng() * 0.05;
                pen.draw(rect(-half, t, half, t + w), {
                    fill: rng() > 0.5 ? light : dark,
                    alpha: 0.05 + 0.07 * contrast
                });
            }
        }

        // Grain lines, wandering slightly across the board.
        const lines = Math.round(70 + 50 * contrast);

        for (let i = 0; i < lines; i += 1) {

            let t = rng() * band;
            const points = [];

            for (let s = -half; s <= half + 0.3; s += 0.3) {
                t += (rng() - 0.5) * 0.008;
                points.push([s, t]);
            }

            pen.draw(poly(points, false), {
                stroke: rng() > 0.45 ? dark : light,
                width: 0.0015 + rng() * 0.006,
                alpha: (0.06 + rng() * 0.16) * (0.5 + contrast),
                join: "round"
            });

        }

        // Pores: short dark dashes along the grain, one path.
        pen.draw((ctx) => {
            for (let i = 0; i < 260; i += 1) {
                const s = (rng() * 2 - 1) * half;
                const t = rng() * band;
                ctx.rect(s, t, 0.01 + rng() * 0.02, 0.0016);
            }
        }, { fill: dark, alpha: 0.18 + 0.2 * contrast });

    },

    /** Burl veneer: eyes and swirls, no direction. */
    burl(pen, base, design, rng, band) {

        const half = pen.side.half;
        const dark = mix(base, 0x000000, 0.5);
        const light = mix(base, 0xffffff, 0.25);

        // Mottled clouds.
        for (let i = 0; i < 90; i += 1) {
            const s = (rng() * 2 - 1) * half;
            const t = rng() * band;
            pen.draw(circle(s, t, 0.02 + rng() * 0.05), {
                fill: rng() > 0.5 ? light : dark,
                alpha: 0.08 + rng() * 0.08
            });
        }

        // Swirls round little dark eyes: four strengths of swirl,
        // each drawn as one path.
        const buckets = [[], [], [], []];
        const eyes = [];

        for (let i = 0; i < 520; i += 1) {

            const s = (rng() * 2 - 1) * half;
            const t = rng() * band;
            const r = 0.006 + rng() * 0.02;
            const a = rng() * Math.PI * 2;
            const sweep = Math.PI * (1.2 + rng());

            buckets[Math.floor(rng() * 4)].push([s, t, r, a, sweep]);

            if (rng() < 0.25) {
                eyes.push([s, t, 0.002 + rng() * 0.003]);
            }

        }

        buckets.forEach((swirls, k) => {
            pen.draw((ctx) => {
                for (const [s, t, r, a, sweep] of swirls) {
                    ctx.moveTo(s + Math.cos(a) * r * 1.8, t + Math.sin(a) * r * 1.8);
                    ctx.ellipse(s, t, r * 1.8, r, a, 0, sweep);
                }
            }, { stroke: dark, width: 0.0012 + k * 0.0008, alpha: 0.16 + k * 0.08 });
        });

        pen.draw((ctx) => {
            for (const [s, t, r] of eyes) {
                circle(s, t, r)(ctx);
            }
        }, { fill: dark, alpha: 0.55 });

    },

    /** Lacquer: deep, smooth, a soft highlight down the middle. */
    lacquer(pen, base, design, rng, band) {

        const half = pen.side.half;
        const steps = 12;

        for (let i = 0; i < steps; i += 1) {
            const t0 = (i / steps) * band;
            const t1 = ((i + 1) / steps) * band;
            const mid = Math.sin(((i + 0.5) / steps) * Math.PI);
            pen.draw(rect(-half, t0, half, t1 + 0.002), {
                fill: mix(base, 0xffffff, 0.1 * mid),
                alpha: 0.6
            });
        }

        // The depth of the finish: the faintest flecks under it.
        for (const tone of [0xffffff, 0x000000]) {
            pen.draw((ctx) => {
                for (let i = 0; i < 150; i += 1) {
                    ctx.rect((rng() * 2 - 1) * half, rng() * band, 0.004, 0.004);
                }
            }, { fill: tone, alpha: 0.05 });
        }

    },

    /** Carbon fibre: a 2/2 twill of shaded tows. */
    carbon(pen, base, design, rng, band) {

        const half = pen.side.half;
        const cell = 0.036;
        const light = mix(base, 0xffffff, 0.2);
        const dark = mix(base, 0x000000, 0.45);

        const cols = Math.ceil((2 * half) / cell) + 2;
        const rows = Math.ceil(band / cell) + 2;

        // A twill: the weave steps one cell per row. Each tow is
        // lit along its length - one half of its cell bright, the
        // other dark - and every bright half on a side is one
        // path, every dark half another.
        const halves = (bright) => (ctx) => {
            for (let j = 0; j < rows; j += 1) {
                for (let i = 0; i < cols; i += 1) {
                    const s = -half + (i - 1) * cell;
                    const t = (j - 1) * cell;
                    const across = ((i + j) >> 1) % 2 === 0;
                    if (across) {
                        ctx.rect(s, bright ? t : t + cell / 2, cell, cell / 2);
                    } else {
                        ctx.rect(bright ? s + cell / 2 : s, t, cell / 2, cell);
                    }
                }
            }
        };

        pen.draw(halves(true), { fill: light, alpha: 0.5 });
        pen.draw(halves(false), { fill: dark, alpha: 0.5 });

    },

    /** Marble: clouds and veins - grey, and gold where asked. */
    marble(pen, base, design, rng, band) {

        const half = pen.side.half;

        for (let i = 0; i < 40; i += 1) {
            const s = (rng() * 2 - 1) * half;
            const t = rng() * band;
            pen.draw(circle(s, t, 0.04 + rng() * 0.1), {
                fill: rng() > 0.6 ? 0xffffff : 0x000000,
                alpha: 0.05
            });
        }

        const vein = (colour, metal, count, width, alpha) => {

            for (let i = 0; i < count; i += 1) {

                let s = (rng() * 2 - 1) * half;
                let t = rng() * band;
                let heading = (rng() - 0.5) * 1.4;
                const points = [[s, t]];

                for (let k = 0; k < 18; k += 1) {
                    heading += (rng() - 0.5) * 0.9;
                    s += Math.cos(heading) * 0.05;
                    t += Math.sin(heading) * 0.05;
                    points.push([s, t]);
                }

                pen.draw(poly(points, false), {
                    stroke: colour,
                    width: width * (0.5 + rng()),
                    alpha,
                    metal,
                    rough: metal ? 0.3 : undefined,
                    join: "round",
                    cap: "round"
                });

            }

        };

        vein(mix(base, 0xffffff, 0.45), false, 26, 0.004, 0.35);

        if (design.metal !== undefined) {
            vein(design.metal, true, 14, 0.005, 0.95);
        }

    }

};

// ------------------------------------------------------------
// Motifs: the inlay, in clear runs of a field
// ------------------------------------------------------------
//
// Each is (pen, run, field, design, rng): `run` is an [s0, s1]
// stretch of one side, `field` the [t0, t1] band it fills.
// Colours come from design.colors / design.metal.

/** Gold (or whatever metal) lines along both edges of a field. */
function edgeLines(pen, run, [t0, t1], colour, metal, w) {

    pen.draw(rect(run[0], t0, run[1], t0 + w), {
        fill: colour, metal, rough: 0.28
    });

    pen.draw(rect(run[0], t1 - w, run[1], t1), {
        fill: colour, metal, rough: 0.28
    });

}

const MOTIFS = {

    none() {},

    pinstripe(pen, run, [t0, t1], design) {

        const h = t1 - t0;

        for (const line of design.lines || [{ at: 0.5, width: 0.08 }]) {
            const t = t0 + line.at * h;
            pen.draw(rect(run[0], t - (line.width * h) / 2,
                run[1], t + (line.width * h) / 2), {
                fill: line.color ?? design.colors[0],
                metal: line.metal === true,
                rough: line.metal ? 0.28 : undefined
            });
        }

    },

    /** Lisbon: blue and white diamond tiles between cobalt lines. */
    azulejo(pen, run, [t0, t1], design) {

        const h = t1 - t0;
        const [cobalt, white] = design.colors;
        const mid = (t0 + t1) / 2;
        const r = 0.36 * h;

        edgeLines(pen, run, [t0, t1], cobalt, false, 0.07 * h);

        along(run, 0.92 * h, (s, i) => {

            const c = s + 0.46 * h;
            const outer = i % 2 === 0 ? white : cobalt;
            const inner = i % 2 === 0 ? cobalt : white;

            pen.draw(poly([[c - r, mid], [c, mid - r], [c + r, mid], [c, mid + r]]), {
                fill: outer, rough: 0.2
            });
            pen.draw(circle(c, mid, 0.11 * h), { fill: inner, rough: 0.2 });

        });

    },

    /** Tokyo: overlapping wave fans, gold-edged. */
    seigaiha(pen, run, [t0, t1], design) {

        const h = t1 - t0;
        const [wave, line] = design.colors;
        const gold = design.metal;
        const inset = 0.12 * h;
        const R = 0.5 * (h - 2 * inset);
        const foot = t1 - inset;

        edgeLines(pen, run, [t0, t1], gold, true, 0.07 * h);

        along(run, R * 1.1, (s) => {

            const c = s + 0.55 * R;

            for (const [k, colour] of [[1, wave], [0.68, line], [0.36, wave]]) {
                pen.draw((ctx) => {
                    ctx.moveTo(c - R * k, foot);
                    ctx.arc(c, foot, R * k, Math.PI, 0);
                    ctx.closePath();
                }, { fill: colour });
            }

            pen.draw((ctx) => {
                ctx.moveTo(c - R, foot);
                ctx.arc(c, foot, R, Math.PI, 0);
            }, { stroke: gold, width: 0.06 * h, metal: true, rough: 0.3 });

        });

    },

    /** Las Vegas: two neon tubes, lit. */
    neon(pen, run, [t0, t1], design) {

        const h = t1 - t0;
        const tubes = [
            [t0 + 0.32 * h, design.colors[0]],
            [t0 + 0.68 * h, design.colors[1]]
        ];

        for (const [t, colour] of tubes) {

            const s0 = run[0] + 0.04;
            const s1 = run[1] - 0.04;

            // The tube: a hot white core in its own colour's glass.
            pen.draw(poly([[s0, t], [s1, t]], false), {
                stroke: colour, width: 0.16 * h, cap: "round",
                rough: 0.12,
                glow: colour, glowWidth: 0.3 * h, glowBlur: 0.05
            });
            pen.draw(poly([[s0, t], [s1, t]], false), {
                stroke: mix(colour, 0xffffff, 0.7), width: 0.05 * h,
                cap: "round", glow: mix(colour, 0xffffff, 0.5),
                glowWidth: 0.08 * h
            });

            // Its electrodes, dark, at each end.
            for (const s of [s0, s1]) {
                pen.draw(circle(s, t, 0.11 * h), { fill: 0x15101a });
            }

        }

    },

    /** Jakarta: the timber cracked open on glowing embers. */
    embers(pen, run, [t0, t1], design, rng) {

        const h = t1 - t0;
        const [hot, core] = design.colors;
        const char = 0x140a06;
        const length = run[1] - run[0];
        const cracks = Math.max(1, Math.round(length / 0.5));

        for (let k = 0; k < cracks; k += 1) {

            let s = run[0] + (k + rng() * 0.6) * (length / cracks);
            let t = t0 + (0.25 + rng() * 0.5) * h;
            const points = [[s, t]];
            const end = Math.min(run[1] - 0.02, s + 0.2 + rng() * 0.35);

            while (s < end) {
                s += 0.02 + rng() * 0.03;
                t = Math.min(t1 - 0.12 * h,
                    Math.max(t0 + 0.12 * h, t + (rng() - 0.5) * 0.35 * h));
                points.push([s, t]);
            }

            const path = poly(points, false);

            pen.draw(path, { stroke: char, width: 0.24 * h, join: "round", cap: "round", rough: 0.8 });
            pen.draw(path, {
                stroke: hot, width: 0.1 * h, join: "round", cap: "round",
                glow: hot, glowWidth: 0.16 * h, glowBlur: 0.03
            });
            pen.draw(path, {
                stroke: core, width: 0.035 * h, join: "round", cap: "round",
                glow: core, glowWidth: 0.05 * h
            });

            // Sparks off the crack.
            for (let i = 0; i < 4; i += 1) {
                const [ps, pt] = points[Math.floor(rng() * points.length)];
                pen.draw(circle(ps + (rng() - 0.5) * 0.04,
                    pt + (rng() - 0.5) * 0.4 * h, 0.012 * h + rng() * 0.02 * h), {
                    fill: core, glow: hot, glowBlur: 0.01
                });
            }

        }

    },

    /** Toronto: a two-tone herringbone parquet band. */
    herringbone(pen, run, [t0, t1], design) {

        const h = t1 - t0;
        const [light, dark, gap] = design.colors;
        const mid = (t0 + t1) / 2;
        const w = h / 2.6;

        edgeLines(pen, run, [t0, t1], gap, false, 0.06 * h);

        const half = h / 2 - 0.06 * h;

        along(run, w, (s, i) => {

            const tone = i % 2 === 0 ? light : dark;

            // Upper half leans one way, lower half the other: a
            // row of chevrons, as parquet is laid.
            pen.draw(poly([
                [s, mid], [s + w, mid], [s + w + half, mid - half], [s + half, mid - half]
            ]), { fill: tone, stroke: gap, width: 0.012 * h });
            pen.draw(poly([
                [s, mid], [s + w, mid], [s + w + half, mid + half], [s + half, mid + half]
            ]), { fill: i % 2 === 0 ? dark : light, stroke: gap, width: 0.012 * h });

        });

    },

    /** Cairo: a gold stepped frieze between turquoise and lapis. */
    frieze(pen, run, [t0, t1], design) {

        const h = t1 - t0;
        const gold = design.metal;
        const [turquoise, lapis] = design.colors;
        const a = t0 + 0.16 * h;
        const b = t1 - 0.16 * h;
        const U = 1.5 * h;

        edgeLines(pen, run, [t0, t1], gold, true, 0.07 * h);

        along(run, U, (s, i) => {

            pen.draw(rect(s + 0.06 * U, a, s + 0.3 * U, b), {
                fill: i % 2 === 0 ? lapis : turquoise, rough: 0.25
            });

            // The steps: three levels up to the middle and down.
            const step = (b - a) / 3;
            const x0 = s + 0.36 * U;
            const x1 = s + 0.94 * U;
            const dx = (x1 - x0) / 6;

            pen.draw(poly([
                [x0, b], [x0, b - step], [x0 + dx, b - step],
                [x0 + dx, b - 2 * step], [x0 + 2 * dx, b - 2 * step],
                [x0 + 2 * dx, a], [x0 + 4 * dx, a], [x0 + 4 * dx, b - 2 * step],
                [x0 + 5 * dx, b - 2 * step], [x0 + 5 * dx, b - step],
                [x1, b - step], [x1, b]
            ]), { fill: gold, metal: true, rough: 0.26 });

        });

    },

    /** Dubai: a lattice of gold eight-point stars. */
    khatam(pen, run, [t0, t1], design) {

        const h = t1 - t0;
        const gold = design.metal;
        const accent = design.colors[0];
        const mid = (t0 + t1) / 2;
        const R = 0.36 * h;
        const U = 1.15 * h;

        edgeLines(pen, run, [t0, t1], gold, true, 0.05 * h);

        // The thread the stars hang on.
        pen.draw(rect(run[0] + 0.02, mid - 0.025 * h, run[1] - 0.02, mid + 0.025 * h), {
            fill: gold, metal: true, rough: 0.28
        });

        along(run, U, (s) => {

            const c = s + U / 2;
            const square = (turn) => {
                const pts = [];
                for (let k = 0; k < 4; k += 1) {
                    const ang = turn + (k * Math.PI) / 2 + Math.PI / 4;
                    pts.push([c + R * Math.cos(ang), mid + R * Math.sin(ang)]);
                }
                return pts;
            };

            pen.draw((ctx) => {
                poly(square(0))(ctx);
                poly(square(Math.PI / 4))(ctx);
            }, { fill: accent, stroke: gold, width: 0.055 * h, metal: true, rough: 0.28, join: "miter" });

            pen.draw(circle(c, mid, 0.1 * h), { fill: gold, metal: true, rough: 0.25 });

        });

    },

    /** Shanghai: gold fretwork - two interlocking square waves. */
    fretwork(pen, run, [t0, t1], design) {

        const h = t1 - t0;
        const gold = design.metal;
        const jade = design.colors[0];
        const a = t0 + 0.18 * h;
        const b = t1 - 0.18 * h;
        const U = 1.0 * h;
        const w = 0.06 * h;

        edgeLines(pen, run, [t0, t1], gold, true, 0.05 * h);

        const wave = (phase, top, bottom) => {
            const pts = [];
            along(run, U, (s, i) => {
                const x = s + phase * U;
                pts.push([x, bottom], [x, top], [x + U / 2, top], [x + U / 2, bottom]);
                if (i === 0) {
                    pts.unshift([s, bottom]);
                }
            });
            return pts;
        };

        pen.draw(poly(wave(0, a, b - 0.3 * (b - a)), false), {
            stroke: gold, width: w, metal: true, rough: 0.28, join: "miter"
        });
        pen.draw(poly(wave(0.5, a + 0.3 * (b - a), b), false), {
            stroke: gold, width: w, metal: true, rough: 0.28, join: "miter"
        });

        along(run, U, (s) => {
            pen.draw(circle(s + U / 4, (a + b) / 2, 0.08 * h), { fill: jade, rough: 0.2 });
            pen.draw(circle(s + (3 * U) / 4, (a + b) / 2, 0.08 * h), { fill: jade, rough: 0.2 });
        });

    },

    /** Paris: gold quatrefoils with rose centres, on a gold thread. */
    quatrefoil(pen, run, [t0, t1], design) {

        const h = t1 - t0;
        const gold = design.metal;
        const rose = design.colors[0];
        const mid = (t0 + t1) / 2;
        const r = 0.16 * h;
        const U = 1.2 * h;

        edgeLines(pen, run, [t0, t1], gold, true, 0.045 * h);

        pen.draw(rect(run[0] + 0.02, mid - 0.02 * h, run[1] - 0.02, mid + 0.02 * h), {
            fill: gold, metal: true, rough: 0.28
        });

        along(run, U, (s) => {

            const c = s + U / 2;

            pen.draw((ctx) => {
                for (const [ds, dt] of [[r, 0], [-r, 0], [0, r], [0, -r]]) {
                    circle(c + ds, mid + dt, r)(ctx);
                }
            }, { fill: mix(design.ground, 0x000000, 0.25), stroke: gold, width: 0.05 * h, metal: true, rough: 0.26 });

            pen.draw(circle(c, mid, 0.1 * h), { fill: rose, rough: 0.2 });

        });

    },

    /** Rio: a carnival mosaic of diamonds, every fourth in gold. */
    mosaic(pen, run, [t0, t1], design) {

        const h = t1 - t0;
        const colours = design.colors;
        const gold = design.metal;
        const grout = mix(design.ground, 0x000000, 0.55);
        const mid = (t0 + t1) / 2;
        const r = 0.42 * h;
        const U = 0.84 * h;

        pen.draw(rect(run[0], t0, run[1], t1), { fill: grout });

        along(run, U, (s, i) => {

            const c = s + U / 2;
            const isGold = i % 4 === 0;

            pen.draw(poly([[c - r, mid], [c, mid - r], [c + r, mid], [c, mid + r]]), {
                fill: isGold ? gold : colours[(i % 4) - 1 < 0 ? 0 : (i % 4) - 1],
                metal: isGold, rough: isGold ? 0.26 : 0.22
            });

            // The half-tiles between, in the darker set.
            pen.draw(poly([[c + r * 0.12, t0 + 0.06 * h], [c + U - r * 0.12, t0 + 0.06 * h], [c + U / 2, mid - r * 0.12]]), {
                fill: mix(colours[i % colours.length], 0x000000, 0.35), rough: 0.25
            });
            pen.draw(poly([[c + r * 0.12, t1 - 0.06 * h], [c + U - r * 0.12, t1 - 0.06 * h], [c + U / 2, mid + r * 0.12]]), {
                fill: mix(colours[(i + 1) % colours.length], 0x000000, 0.35), rough: 0.25
            });

        });

    },

    /** Istanbul: Iznik tiles - cobalt flowers on white, in gold. */
    iznik(pen, run, [t0, t1], design) {

        const h = t1 - t0;
        const gold = design.metal;
        const [white, cobalt, turquoise, coral] = design.colors;
        const mid = (t0 + t1) / 2;
        const U = h;

        pen.draw(rect(run[0], t0, run[1], t1), { fill: gold, metal: true, rough: 0.3 });

        along(run, U, (s) => {

            const c = s + U / 2;
            const k = 0.42 * h;

            pen.draw(rect(c - k, mid - k, c + k, mid + k), { fill: white, rough: 0.18 });

            // Four cobalt petals.
            pen.draw((ctx) => {
                for (let p = 0; p < 4; p += 1) {
                    const ang = (p * Math.PI) / 2;
                    ctx.moveTo(c, mid);
                    ctx.ellipse(c + Math.cos(ang) * 0.2 * h, mid + Math.sin(ang) * 0.2 * h,
                        0.18 * h, 0.08 * h, ang, 0, Math.PI * 2);
                }
            }, { fill: cobalt, rough: 0.18 });

            // Turquoise in the corners, coral at the heart.
            for (const [ds, dt] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
                pen.draw(circle(c + ds * 0.3 * h, mid + dt * 0.3 * h, 0.07 * h), {
                    fill: turquoise, rough: 0.18
                });
            }

            pen.draw(circle(c, mid, 0.08 * h), { fill: coral, rough: 0.18 });

        });

    },

    /** Venice: gold damask scrolls, a crimson line beside them. */
    damask(pen, run, [t0, t1], design) {

        const h = t1 - t0;
        const gold = design.metal;
        const crimson = design.colors[0];
        const mid = (t0 + t1) / 2 + 0.04 * h;
        const U = 1.3 * h;

        pen.draw(rect(run[0], t0, run[1], t0 + 0.1 * h), { fill: crimson, rough: 0.2 });
        pen.draw(rect(run[0], t1 - 0.05 * h, run[1], t1), { fill: gold, metal: true, rough: 0.28 });

        // The vine: a wave through the field ...
        const vine = [];
        for (let s = run[0] + 0.03; s <= run[1] - 0.03; s += 0.01) {
            vine.push([s, mid + Math.sin(((s - run[0]) / U) * Math.PI * 2) * 0.22 * h]);
        }

        pen.draw(poly(vine, false), {
            stroke: gold, width: 0.06 * h, metal: true, rough: 0.28, join: "round", cap: "round"
        });

        // ... curling at every crest and trough, with a leaf.
        along(run, U / 2, (s, i) => {

            const c = s + U / 4;
            const up = i % 2 === 0 ? -1 : 1;
            const ct = mid + up * 0.22 * h;

            pen.draw((ctx) => {
                ctx.arc(c + 0.12 * h, ct + up * 0.08 * h, 0.1 * h,
                    up < 0 ? Math.PI : 0, up < 0 ? Math.PI * 2.6 : Math.PI * 1.6);
            }, { stroke: gold, width: 0.045 * h, metal: true, rough: 0.28, cap: "round" });

            pen.draw((ctx) => {
                ctx.ellipse(c - 0.14 * h, ct - up * 0.02 * h, 0.09 * h, 0.035 * h,
                    up * 0.6, 0, Math.PI * 2);
            }, { fill: gold, metal: true, rough: 0.28 });

        });

    },

    /** Monaco: platinum racing stripes and a rose pin. */
    racing(pen, run, [t0, t1], design) {

        const h = t1 - t0;
        const platinum = design.metal;
        const rose = design.colors[0];

        pen.draw(rect(run[0], t0 + 0.12 * h, run[1], t0 + 0.38 * h), {
            fill: platinum, metal: true, rough: 0.22
        });
        pen.draw(rect(run[0], t0 + 0.47 * h, run[1], t0 + 0.53 * h), {
            fill: rose, rough: 0.2
        });
        pen.draw(rect(run[0], t0 + 0.62 * h, run[1], t0 + 0.88 * h), {
            fill: platinum, metal: true, rough: 0.22
        });

    },

    /** Manhattan: Art Deco - stepped gold lines and gold fans. */
    deco(pen, run, [t0, t1], design) {

        const h = t1 - t0;
        const gold = design.metal;
        const mid = (t0 + t1) / 2;
        const U = 2.2 * h;
        const w = 0.06 * h;

        edgeLines(pen, run, [t0, t1], gold, true, w);

        // The middle line steps up into a ziggurat each motif ...
        const pts = [[run[0] + 0.02, mid]];
        along(run, U, (s) => {
            const x0 = s + 0.25 * U;
            const x1 = s + 0.75 * U;
            const st = 0.14 * h;
            pts.push(
                [x0, mid], [x0, mid - st], [x0 + 0.08 * U, mid - st],
                [x0 + 0.08 * U, mid - 2 * st], [x1 - 0.08 * U, mid - 2 * st],
                [x1 - 0.08 * U, mid - st], [x1, mid - st], [x1, mid]);
        });
        pts.push([run[1] - 0.02, mid]);

        pen.draw(poly(pts, false), { stroke: gold, width: w, metal: true, rough: 0.24 });

        // ... and a sunburst fan opens below each ziggurat.
        along(run, U, (s) => {

            const c = s + U / 2;
            const foot = t1 - 0.1 * h;
            const R = 0.36 * h;

            pen.draw((ctx) => {
                for (let k = 0; k <= 6; k += 1) {
                    const ang = Math.PI + (k / 6) * Math.PI;
                    ctx.moveTo(c, foot);
                    ctx.lineTo(c + Math.cos(ang) * R, foot + Math.sin(ang) * R);
                }
            }, { stroke: gold, width: 0.035 * h, metal: true, rough: 0.24 });

        });

    }

};

// ------------------------------------------------------------
// Painting a skin
// ------------------------------------------------------------

function newCanvas(width, height, factory) {

    if (factory) {
        return factory(width, height);
    }

    if (!HAS_DOM) {
        return null;
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;

    return canvas;

}

/**
 * Paints one venue's rail onto three canvases and returns them, or
 * null when there is no canvas to paint on.
 *
 * @param {object} env - a TABLE_ENVIRONMENTS entry
 * @param {object} layout - from PoolTable.railLayout()
 * @param {object} [options]
 * @param {(w: number, h: number) => object} [options.createCanvas]
 *   a canvas factory - tests pass a recording double
 */
export function paintRailSkin(env, layout, options = {}) {

    const design = env && env.railDesign;

    if (!design || !layout) {
        return null;
    }

    const P = RAIL_SKIN.PX_PER_UNIT;
    const PL = RAIL_SKIN.LAYER_PX_PER_UNIT;
    const W = 2 * layout.frameX;
    const H = 2 * layout.frameZ;

    const colour = newCanvas(Math.ceil(W * P), Math.ceil(H * P), options.createCanvas);
    const surfaceCanvas = newCanvas(Math.ceil(W * PL), Math.ceil(H * PL), options.createCanvas);
    const glow = newCanvas(Math.ceil(W * PL), Math.ceil(H * PL), options.createCanvas);

    if (!colour || !surfaceCanvas || !glow) {
        return null;
    }

    const base = baseColour(design, env.wood.rail);
    const full = { ...design, ground: base };

    const layers = [
        { kind: "colour", P, ctx: colour.getContext("2d") },
        { kind: "surface", P: PL, ctx: surfaceCanvas.getContext("2d") },
        { kind: "glow", P: PL, ctx: glow.getContext("2d") }
    ];

    // Grounds: the base colour, the base finish, no light.
    const ground = {
        colour: css(base),
        surface: surface(design.finish ?? 0.4, design.base === "carbon" ? 0.1 : 0.02),
        glow: "rgb(0,0,0)"
    };

    for (const layer of layers) {
        const c = layer.ctx;
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.fillStyle = ground[layer.kind];
        c.fillRect(0, 0, c.canvas ? c.canvas.width : W * layer.P,
            c.canvas ? c.canvas.height : H * layer.P);
    }

    const painter = BASES[design.base] || BASES.grain;
    const motif = MOTIFS[design.motif] || MOTIFS.none;
    const field = layout.fields[design.field || "inner"] || layout.fields.inner;

    for (const side of railSides(layout)) {

        const rng = seededRandom(`${env.id}:${side.name}`);

        for (const layer of layers) {
            layer.ctx.save();
        }

        clipToSide(layers, side, layout.band);

        const pen = makePen(layers, side);

        painter(pen, base, full, rng, layout.band);

        // A fine seam where two boards meet, along each mitre.
        if (design.base === "grain" || design.base === "burl") {
            for (const end of [-1, 1]) {
                pen.draw(poly([
                    // from under the corner's metal on: the bit
                    // outside it was only a stray dark mark
                    [end * (side.half - Math.min(0.17, layout.band)), Math.min(0.17, layout.band)],
                    [end * (side.half - layout.band), layout.band]
                ], false), {
                    stroke: mix(base, 0x000000, 0.6), width: 0.004, alpha: 0.8
                });
            }
        }

        for (const run of clearRuns(layout, side, field[0], field[1])) {
            motif(pen, run, field, full, rng);
        }

        // A second motif in the sights' field, if the design has one.
        if (design.sightMotif && MOTIFS[design.sightMotif]) {
            const sightField = layout.fields.sights;
            for (const run of clearRuns(layout, side, sightField[0], sightField[1])) {
                MOTIFS[design.sightMotif](pen, run, sightField, full, rng);
            }
        }

        for (const layer of layers) {
            layer.ctx.restore();
        }

    }

    return { colour, surface: surfaceCanvas, glow, base };

}

/**
 * The texture placement that lands a skin painted in table
 * coordinates on the rail's top face (see the header).
 */
export function skinTransform(layout) {

    return {
        repeat: { x: 1 / (2 * layout.frameX), y: 1 / (2 * layout.frameZ) },
        offset: { x: 0.5, y: 0.5 }
    };

}

function toTexture(canvas, layout, srgb) {

    const texture = new THREE.CanvasTexture(canvas);
    const place = skinTransform(layout);

    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.repeat.set(place.repeat.x, place.repeat.y);
    texture.offset.set(place.offset.x, place.offset.y);
    texture.anisotropy = 8;

    if (srgb) {
        texture.colorSpace = THREE.SRGBColorSpace;
    }

    return texture;

}

// ------------------------------------------------------------
// The cache
// ------------------------------------------------------------

const cache = new Map();

/**
 * One venue's rail skin as textures, painted once and kept while
 * it is in use or about to be. Null when there is no canvas, or
 * when painting fails - a cosmetic step never throws on a paid
 * table.
 *
 * @returns {{map, surface, glow, glowIntensity}|null}
 */
export function getRailSkin(env, layout, keep = null) {

    if (!env || !env.railDesign || !layout) {
        return null;
    }

    const key = env.id;

    if (cache.has(key)) {
        const hit = cache.get(key);
        cache.delete(key);
        cache.set(key, hit);
        return hit;
    }

    let painted = null;

    try {
        painted = paintRailSkin(env, layout);
    } catch (error) {
        console.warn("[rail] could not paint the rail for", key, error);
        painted = null;
    }

    if (!painted) {
        return null;
    }

    const skin = {
        id: key,
        map: toTexture(painted.colour, layout, true),
        surface: toTexture(painted.surface, layout, false),
        glow: toTexture(painted.glow, layout, true),
        glowIntensity: env.railDesign.glow || 0
    };

    cache.set(key, skin);

    // Oldest first, never the one just painted and never `keep` -
    // the skin still on the table.
    for (const [id, old] of [...cache]) {
        if (cache.size <= RAIL_SKIN.CACHE) {
            break;
        }
        if (id !== key && id !== keep) {
            cache.delete(id);
            disposeSkin(old);
        }
    }

    return skin;

}

function disposeSkin(skin) {
    skin.map.dispose();
    skin.surface.dispose();
    skin.glow.dispose();
}

/** Drops every cached skin (PoolTable.dispose). */
export function disposeRailSkins() {

    for (const skin of cache.values()) {
        disposeSkin(skin);
    }

    cache.clear();

}

export { BASES as RAIL_BASE_PAINTERS, MOTIFS as RAIL_MOTIF_PAINTERS };
