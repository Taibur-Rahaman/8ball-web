// ============================================================
// VENUE ART - one city scene per venue card
// ============================================================
//
// 2026-12-07: sixteen venues, each named after a city, each card
// showing that city. Every picture here is drawn in code - shapes,
// gradients and seeded window lights in an inline SVG. No image
// file, no font, no network request, and nothing copied: the
// landmarks are our own simplified silhouettes (a clock tower, a
// harbour arch, a lattice tower, a domed skyline), drawn the way a
// travel poster would, not traced from any photograph or game.
//
// ---- WHAT A CARD GETS ----
//
//   svg       the scene, 320 x 180, cropped to fill the card
//             (preserveAspectRatio slice)
//   felt      the cloth on the little table drawn over the scene -
//             the same cloth the match is played on, as a swatch
//             (TableEnvironmentConfig holds the in-game tint)
//   feltDeep  the cloth's shadowed edge
//   rail      the little table's rail
//   glow      the light the scene throws on the card
//   gold      true for the top venues, which get a gold frame
//
// ---- RULES EVERY SCENE KEEPS (VenueArtTest checks them) ----
//
//   * presentation attributes only - no style="", no <style>, no
//     script, no event handler, no <image>, no external link, so the
//     markup is inert and safe to assign as innerHTML
//   * every id is prefixed with the venue id, because sixteen
//     scenes share one document and a shared id would make one
//     card's gradient paint another's sky
//   * deterministic: window lights and stars come from a seeded
//     generator, so the same build always draws the same city
//
// The lower middle of every scene is open water, sand, cloud or a
// floor, because that is where the card puts the little table.

import { venueRules } from "../../../shared/venue/venueRules.js";

const W = 320;
const H = 180;

/** Seeded, so a city's lights are the same on every load. */
function seeded(seed) {

    let state = seed >>> 0;

    return () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 4294967296;
    };

}

/** Coordinates to one decimal: smaller markup, same picture. */
const n = (v) => String(Math.round(v * 10) / 10);

const attrs = (extra) => (extra ? ` ${extra}` : "");

function rect(x, y, w, h, fill, extra = "") {
    return `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="${fill}"${attrs(extra)}/>`;
}

function poly(points, fill, extra = "") {
    const list = points.map(([x, y]) => `${n(x)},${n(y)}`).join(" ");
    return `<polygon points="${list}" fill="${fill}"${attrs(extra)}/>`;
}

function circle(cx, cy, r, fill, extra = "") {
    return `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="${fill}"${attrs(extra)}/>`;
}

function ellipse(cx, cy, rx, ry, fill, extra = "") {
    return `<ellipse cx="${n(cx)}" cy="${n(cy)}" rx="${n(rx)}" ry="${n(ry)}" fill="${fill}"${attrs(extra)}/>`;
}

function path(d, fill, extra = "") {
    return `<path d="${d}" fill="${fill}"${attrs(extra)}/>`;
}

function line(x1, y1, x2, y2, stroke, width, extra = "") {
    return `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke="${stroke}" stroke-width="${n(width)}"${attrs(extra)}/>`;
}

function gradient(id, stops, vertical = true) {
    const dir = vertical ? `x1="0" y1="0" x2="0" y2="1"` : `x1="0" y1="0" x2="1" y2="0"`;
    const body = stops.map(([offset, color, opacity]) =>
        `<stop offset="${offset}" stop-color="${color}"` +
        (opacity === undefined ? "" : ` stop-opacity="${opacity}"`) + "/>").join("");
    return `<linearGradient id="${id}" ${dir}>${body}</linearGradient>`;
}

function radial(id, color, inner = 0.85) {
    return `<radialGradient id="${id}">` +
        `<stop offset="0" stop-color="${color}" stop-opacity="${inner}"/>` +
        `<stop offset="1" stop-color="${color}" stop-opacity="0"/>` +
        "</radialGradient>";
}

/**
 * Many small rectangles of one colour, as ONE path. A city has
 * hundreds of lit windows; one <rect> each made a single card's
 * markup 40 KB. Batched, it is a few KB. Opacity is bucketed into
 * three steps so a row still twinkles unevenly.
 */
class Batch {

    constructor() {
        this.groups = new Map();
    }

    add(color, opacity, x, y, w, h) {
        this.addPath(color, opacity, `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}z`);
    }

    addPath(color, opacity, d) {
        const level = opacity >= 0.85 ? "1" : (opacity >= 0.6 ? "0.75" : "0.5");
        const key = `${color}|${level}`;
        const list = this.groups.get(key);
        if (list) list.push(d); else this.groups.set(key, [d]);
    }

    svg() {
        let out = "";
        for (const [key, list] of this.groups) {
            const [color, level] = key.split("|");
            out += `<path d="${list.join("")}" fill="${color}"` +
                (level === "1" ? "" : ` opacity="${level}"`) + "/>";
        }
        this.groups.clear();
        return out;
    }

}

/** Stars in the top of the sky. */
function stars(rand, count, maxY, color = "#ffffff") {
    const batch = new Batch();
    for (let i = 0; i < count; i += 1) {
        const size = rand() < 0.15 ? 1.4 : 0.9;
        batch.add(color, 0.35 + rand() * 0.6, rand() * W, rand() * maxY, size, size);
    }
    return batch.svg();
}

/**
 * A row of buildings standing on `base`, left to right from x0 to
 * x1, with seeded lit windows. Returns the markup: the row as one
 * path, then its windows, so a nearer row drawn later covers them.
 */
function skyline(rand, {
    x0 = 0, x1 = W, base, minH, maxH, minW = 10, maxW = 24,
    fill, lit = null, litShare = 0.3, gap = 0, roofs = true
}) {

    let shapes = "";
    const windows = new Batch();
    let x = x0;

    const box = (bx, by, bw, bh) =>
        `M${n(bx)} ${n(by)}h${n(bw)}v${n(bh)}h${n(-bw)}z`;

    while (x < x1) {

        const w = minW + rand() * (maxW - minW);
        const h = minH + rand() * (maxH - minH);
        const top = base - h;

        shapes += box(x, top, w + 0.6, h + 0.5);

        // An occasional stepped top or mast, so the row is not a
        // bar chart.
        if (roofs && rand() < 0.3) {
            const inset = w * 0.22;
            const step = 3 + rand() * 5;
            shapes += box(x + inset, top - step, w - inset * 2, step + 0.5);
            if (rand() < 0.4) {
                shapes += box(x + w / 2 - 0.5, top - step - 6, 1, 6);
            }
        }

        if (lit) {
            const colors = Array.isArray(lit) ? lit : [lit];
            for (let wy = top + 3; wy < base - 3; wy += 4.5) {
                for (let wx = x + 2; wx < x + w - 2.5; wx += 3.6) {
                    if (rand() < litShare) {
                        const c = colors[Math.floor(rand() * colors.length)];
                        windows.add(c, 0.55 + rand() * 0.45, wx, wy, 1.6, 2);
                    }
                }
            }
        }

        x += w + gap;

    }

    return `<path d="${shapes}" fill="${fill}"/>` + windows.svg();

}

/** Horizontal glints on water, under a light at `cx`. */
function glints(rand, { cx, y0, y1, spread, color, count = 14 }) {
    const batch = new Batch();
    for (let i = 0; i < count; i += 1) {
        const t = i / count;
        const y = y0 + (y1 - y0) * t + rand() * 2;
        const w = (spread * (0.4 + t)) * (0.4 + rand() * 0.6);
        const x = cx - w / 2 + (rand() - 0.5) * spread * 0.4;
        batch.add(color, 0.95 - t * 0.6, x, y, w, 1);
    }
    return batch.svg();
}

/** Vertical light streaks reflected in water. */
function reflections(rand, { x0, x1, y0, y1, colors, count }) {
    const batch = new Batch();
    for (let i = 0; i < count; i += 1) {
        const x = x0 + rand() * (x1 - x0);
        const c = colors[Math.floor(rand() * colors.length)];
        let y = y0 + rand() * 4;
        while (y < y1) {
            const len = 1.5 + rand() * 3.5;
            batch.add(c, 0.3 + rand() * 0.5, x + (rand() - 0.5) * 1.2, y, 1.1, len);
            y += len + 1.5 + rand() * 3;
        }
    }
    return batch.svg();
}

/** Lit windows for a single drawn building, batched. */
function lights(rand, { x0, x1, y0, y1, share, color, dx = 3.6, dy = 4.5 }) {
    const batch = new Batch();
    for (let y = y0; y < y1; y += dy) {
        for (let x = x0; x < x1; x += dx) {
            if (rand() < share) batch.add(color, 0.5 + rand() * 0.5, x, y, 1.6, 2);
        }
    }
    return batch.svg();
}

/** A palm tree whose trunk stands at (x, base). */
function palm(x, base, height, lean, fill) {
    const topX = x + lean;
    const topY = base - height;
    let out = path(
        `M${n(x - 2)} ${n(base)} Q${n(x + lean * 0.3)} ${n(base - height * 0.6)} ` +
        `${n(topX - 1)} ${n(topY)} L${n(topX + 1)} ${n(topY)} ` +
        `Q${n(x + lean * 0.3 + 2)} ${n(base - height * 0.6)} ${n(x + 2)} ${n(base)} Z`,
        fill);
    const fronds = [[-16, 4], [-11, -6], [0, -9], [11, -6], [16, 5], [-6, 8], [7, 8]];
    for (const [dx, dy] of fronds) {
        out += path(
            `M${n(topX)} ${n(topY)} Q${n(topX + dx * 0.5)} ${n(topY + dy * 0.5 - 4)} ` +
            `${n(topX + dx)} ${n(topY + dy)} Q${n(topX + dx * 0.5)} ${n(topY + dy * 0.5 - 1)} ` +
            `${n(topX)} ${n(topY + 1)} Z`, fill);
    }
    return out;
}

/**
 * A crescent: the disc of radius r at (cx, cy) with a second disc
 * offset by `bite` taken out of it.
 */
function crescent(cx, cy, r, bite, fill, extra = "") {
    const x1 = cx;
    const y1 = cy - r;
    const y2 = cy + r;
    return path(
        `M${n(x1)} ${n(y1)} A${n(r)} ${n(r)} 0 1 0 ${n(x1)} ${n(y2)} ` +
        `A${n(r * bite)} ${n(r)} 0 1 1 ${n(x1)} ${n(y1)} Z`,
        fill, extra);
}

function svg(id, defs, body) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" ` +
        `preserveAspectRatio="xMidYMid slice" focusable="false" aria-hidden="true">` +
        `<defs>${defs}</defs>${body}</svg>`;
}

// ============================================================
// THE SIXTEEN CITIES
// ============================================================

function london() {
    const id = "london";
    const r = seeded(101);
    const defs =
        gradient(`${id}-sky`, [[0, "#1c2547"], [0.5, "#5a4170"], [0.8, "#c97258"], [1, "#f0b47a"]]) +
        gradient(`${id}-river`, [[0, "#3a3550"], [1, "#0e1226"]]) +
        radial(`${id}-sun`, "#ffcf8a");
    let b = rect(0, 0, W, H, `url(#${id}-sky)`);
    b += circle(232, 98, 46, `url(#${id}-sun)`);
    b += circle(232, 98, 13, "#ffd9a0");
    b += skyline(r, { base: 112, minH: 8, maxH: 26, minW: 8, maxW: 18, fill: "#46334f" });
    // the observation wheel
    b += line(250, 72, 238, 112, "#2a2034", 2.4) + line(250, 72, 262, 112, "#2a2034", 2.4);
    b += circle(250, 72, 31, "none", `stroke="#2a2034" stroke-width="2.2"`);
    b += circle(250, 72, 26, "none", `stroke="#2a2034" stroke-width="0.8"`);
    let spokes = "";
    const pods = new Batch();
    for (let i = 0; i < 16; i += 1) {
        const a = (i / 16) * Math.PI * 2;
        spokes += `M250 72L${n(250 + Math.cos(a) * 31)} ${n(72 + Math.sin(a) * 31)}`;
        pods.add("#ffd28a", 0.85, 250 + Math.cos(a) * 33 - 1.6, 72 + Math.sin(a) * 33 - 1.6, 3.2, 3.2);
    }
    b += path(spokes, "none", `stroke="#2a2034" stroke-width="0.6"`) + pods.svg();
    b += circle(250, 72, 3, "#2a2034");
    // the long Gothic front and its clock tower
    b += rect(86, 86, 92, 26, "#2a2036");
    const front = new Batch();
    for (let x = 88; x < 176; x += 8) {
        front.add("#2a2036", 1, x, 82, 3, 5);
        front.add("#ffcf7a", 0.7, x + 1, 92, 2, 5);
    }
    b += front.svg();
    b += rect(120, 74, 10, 14, "#2a2036") + poly([[119, 74], [125, 64], [131, 74]], "#2a2036");
    b += rect(150, 78, 8, 10, "#2a2036") + poly([[149, 78], [154, 70], [159, 78]], "#2a2036");
    b += rect(68, 52, 18, 60, "#2a2036");
    b += rect(66, 38, 22, 16, "#2a2036");
    b += circle(77, 46, 5.6, "#f7dc96") + line(77, 46, 77, 42.5, "#2a2036", 0.9) + line(77, 46, 79.6, 46, "#2a2036", 0.9);
    b += poly([[66, 38], [77, 16], [88, 38]], "#2a2036");
    b += line(77, 16, 77, 8, "#2a2036", 1.2);
    const bands = new Batch();
    for (let y = 58; y < 108; y += 7) bands.add("#3c2e48", 1, 71, y, 12, 1.2);
    b += bands.svg();
    // bridge and river
    b += rect(0, 112, W, 4, "#211a2c");
    let arches = "";
    for (let x = 6; x < W; x += 34) arches += `M${x} 116Q${x + 17} 104 ${x + 34} 116z`;
    b += path(arches, "#211a2c");
    b += rect(0, 116, W, 64, `url(#${id}-river)`);
    b += glints(r, { cx: 232, y0: 118, y1: 170, spread: 46, color: "#ffc98a", count: 16 });
    b += reflections(r, { x0: 90, x1: 178, y0: 118, y1: 150, colors: ["#ffcf7a"], count: 9 });
    // the embankment either side, close by
    b += skyline(r, { x0: -4, x1: 54, base: 150, minH: 26, maxH: 46, minW: 12, maxW: 20, fill: "#120e1c", lit: "#ffc46a", litShare: 0.35 });
    b += skyline(r, { x0: 272, x1: 330, base: 150, minH: 24, maxH: 44, minW: 12, maxW: 20, fill: "#120e1c", lit: "#ffc46a", litShare: 0.35 });
    b += rect(0, 150, 56, 30, "#0c0914") + rect(270, 150, 60, 30, "#0c0914");
    return svg(id, defs, b);
}

function sydney() {
    const id = "sydney";
    const r = seeded(202);
    const defs =
        gradient(`${id}-sky`, [[0, "#061230"], [0.55, "#123a6a"], [1, "#2f86b6"]]) +
        gradient(`${id}-sea`, [[0, "#14466e"], [1, "#05122a"]]) +
        radial(`${id}-moon`, "#e8f2ff", 0.5);
    let b = rect(0, 0, W, H, `url(#${id}-sky)`);
    b += stars(r, 42, 70);
    b += circle(56, 32, 22, `url(#${id}-moon)`) + circle(56, 32, 8.5, "#f4f2e6");
    b += skyline(r, { x0: 150, x1: 330, base: 110, minH: 14, maxH: 52, minW: 8, maxW: 18, fill: "#0e2848", lit: ["#ffd98a", "#bfe6ff"], litShare: 0.35 });
    // the harbour arch
    b += path("M168 110 Q248 50 328 110", "none", `stroke="#081730" stroke-width="5"`);
    b += path("M168 110 Q248 60 328 110", "none", `stroke="#081730" stroke-width="2"`);
    let hangers = "";
    for (let x = 180; x < 320; x += 8) {
        const t = (x - 168) / 160;
        const y = (1 - t) * (1 - t) * 110 + 2 * (1 - t) * t * 50 + t * t * 110;
        hangers += `M${x} ${n(y + 1)}V98`;
    }
    b += path(hangers, "none", `stroke="#081730" stroke-width="0.9"`);
    b += rect(158, 96, 172, 3.5, "#081730");
    b += rect(160, 84, 12, 26, "#0b1d38") + rect(316, 84, 12, 26, "#0b1d38");
    const deck = new Batch();
    for (let x = 166; x < 330; x += 6) deck.add("#ffe0a0", 0.9, x - 0.7, 96.8, 1.4, 1.4);
    b += deck.svg();
    // the sail roofs on their podium
    b += rect(26, 104, 120, 7, "#c7bcab");
    const shell = (x, w, h, lit, shade) =>
        path(`M${x} 105 Q${x + w * 0.15} ${105 - h} ${x + w} ${105 - h * 1.05} Q${x + w * 0.7} ${105 - h * 0.45} ${x + w * 0.78} 105 Z`, lit) +
        path(`M${x + w * 0.78} 105 Q${x + w * 0.7} ${105 - h * 0.45} ${x + w} ${105 - h * 1.05} L${x + w * 0.98} 105 Z`, shade);
    b += shell(30, 34, 22, "#f2eee4", "#cfc8bb");
    b += shell(52, 40, 32, "#f6f3ea", "#d4cdc0");
    b += shell(80, 36, 26, "#f2eee4", "#cfc8bb");
    b += shell(104, 30, 18, "#eeeae0", "#cbc4b6");
    b += rect(26, 110, 124, 2, "#9c917f");
    // harbour water
    b += rect(0, 111, W, 69, `url(#${id}-sea)`);
    b += reflections(r, { x0: 160, x1: 320, y0: 113, y1: 160, colors: ["#ffd98a", "#bfe6ff"], count: 22 });
    b += reflections(r, { x0: 30, x1: 146, y0: 113, y1: 150, colors: ["#f6f1e6"], count: 10 });
    b += glints(r, { cx: 56, y0: 116, y1: 165, spread: 30, color: "#e8f2ff", count: 10 });
    return svg(id, defs, b);
}

function lisbon() {
    const id = "lisbon";
    const r = seeded(303);
    const defs =
        gradient(`${id}-sky`, [[0, "#3b2b6a"], [0.45, "#b0546c"], [0.75, "#ee8a4c"], [1, "#f8c878"]]) +
        gradient(`${id}-river`, [[0, "#8a5a6a"], [1, "#2a1a3a"]]) +
        radial(`${id}-sun`, "#ffd890");
    let b = rect(0, 0, W, H, `url(#${id}-sky)`);
    b += circle(258, 96, 52, `url(#${id}-sun)`) + circle(258, 96, 16, "#ffe6a8");
    // the red suspension bridge
    b += rect(150, 106, 180, 3, "#8e2d24");
    b += rect(203, 64, 5, 44, "#b23a2e") + rect(284, 64, 5, 44, "#b23a2e");
    b += rect(201, 74, 9, 2, "#b23a2e") + rect(282, 74, 9, 2, "#b23a2e");
    b += path("M140 106 Q180 98 205 64", "none", `stroke="#b23a2e" stroke-width="1.4"`);
    b += path("M205 64 Q246 104 286 64", "none", `stroke="#b23a2e" stroke-width="1.4"`);
    b += path("M286 64 Q306 94 330 104", "none", `stroke="#b23a2e" stroke-width="1.4"`);
    let hangers = "";
    for (let x = 212; x < 282; x += 6) {
        const t = (x - 205) / 81;
        const y = (1 - t) * (1 - t) * 64 + 2 * (1 - t) * t * 104 + t * t * 64;
        hangers += `M${x} ${n(y)}V106`;
    }
    b += path(hangers, "none", `stroke="#b23a2e" stroke-width="0.5"`);
    // the river
    b += rect(0, 109, W, 71, `url(#${id}-river)`);
    b += glints(r, { cx: 258, y0: 111, y1: 168, spread: 52, color: "#ffd08a", count: 18 });
    // the hill of houses, left
    b += path("M-2 180 L-2 66 Q40 60 86 92 Q120 116 150 180 Z", "#6a3236");
    const house = ["#f3d9a6", "#e8a088", "#f7e8c8", "#a9c9d6", "#f0c080", "#d98f7a"];
    const walls = new Batch();
    const roofs = new Batch();
    const panes = new Batch();
    for (let row = 0; row < 7; row += 1) {
        for (let col = 0; col < 7; col += 1) {
            const x = -2 + col * 15 + (row % 2) * 6 + r() * 3;
            const yHill = 70 + Math.max(0, x - 20) * 0.42;
            const y = yHill + row * 12 + r() * 3;
            if (y > 172 || x > 112 + row * 6) continue;
            const w = 11 + r() * 3;
            walls.add(house[Math.floor(r() * house.length)], 1, x, y, w, 12);
            roofs.addPath("#b8563a", 1, `M${n(x - 1)} ${n(y)}L${n(x + w / 2)} ${n(y - 5)}L${n(x + w + 1)} ${n(y)}z`);
            panes.add("#5a3a3a", 1, x + 2.5, y + 4, 2, 3);
            panes.add("#5a3a3a", 1, x + w - 4.5, y + 4, 2, 3);
        }
    }
    b += walls.svg() + roofs.svg() + panes.svg();
    // the yellow tram on its hill street
    b += path("M-4 150 Q40 140 96 152", "none", `stroke="#3a2026" stroke-width="2"`);
    b += path("M-4 128 Q40 118 96 130", "none", `stroke="#3a2026" stroke-width="0.6"`);
    b += rect(28, 132, 40, 15, "#f2c230", `rx="2.5"`);
    b += rect(28, 129, 40, 3, "#e0a820", `rx="1"`);
    for (let x = 31; x < 66; x += 7) b += rect(x, 135, 5, 5, "#fff3c4");
    b += rect(28, 144, 40, 3, "#b83a2a");
    b += line(48, 129, 52, 122, "#3a2026", 0.8);
    b += circle(36, 148, 2, "#2a1820") + circle(60, 148, 2, "#2a1820");
    return svg(id, defs, b);
}

function tokyo() {
    const id = "tokyo";
    const r = seeded(404);
    const defs =
        gradient(`${id}-sky`, [[0, "#0d0e2c"], [0.6, "#291f60"], [1, "#6a3878"]]) +
        gradient(`${id}-water`, [[0, "#2a1f50"], [1, "#0a0a1c"]]) +
        radial(`${id}-moon`, "#ffe6c0", 0.55);
    let b = rect(0, 0, W, H, `url(#${id}-sky)`);
    b += stars(r, 26, 60);
    b += circle(160, 44, 34, `url(#${id}-moon)`) + circle(160, 44, 14, "#fbe9c4");
    b += skyline(r, { base: 120, minH: 16, maxH: 54, minW: 9, maxW: 20, fill: "#191740", lit: ["#ffd28a", "#8fd8ff"], litShare: 0.32 });
    // the lattice tower, right
    b += poly([[214, 120], [230, 40], [234, 40], [250, 120]], "none", `stroke="#ef5a3c" stroke-width="1.6"`);
    let lattice = "";
    for (let y = 50; y < 120; y += 8) {
        const half = 2 + (y - 40) * 0.2;
        lattice += `M${n(232 - half)} ${y}L${n(232 + half)} ${y + 8}M${n(232 + half)} ${y}L${n(232 - half)} ${y + 8}`;
    }
    b += path(lattice, "none", `stroke="#ef5a3c" stroke-width="0.6"`);
    b += rect(222, 70, 20, 4, "#f4f0ea") + rect(226, 90, 12, 3, "#f4f0ea");
    b += rect(229, 52, 6, 3, "#f4f0ea");
    b += line(232, 40, 232, 14, "#ef5a3c", 1.2);
    // the pagoda, left
    const roof = (cx, y, w) =>
        path(`M${cx - w} ${y} Q${cx} ${y - 7} ${cx + w} ${y} L${cx + w - 3} ${y + 2.5} L${cx - w + 3} ${y + 2.5} Z`, "#1c1030");
    let y = 112;
    let w = 26;
    for (let tier = 0; tier < 5; tier += 1) {
        b += rect(64 - w * 0.55, y - 12, w * 1.1, 12, "#24143a");
        b += rect(64 - 1.5, y - 9, 3, 4, "#ffb45a", `opacity="0.8"`);
        b += roof(64, y - 12, w);
        y -= 15;
        w -= 3.6;
    }
    b += line(64, y + 3, 64, y - 14, "#1c1030", 1.4);
    for (let k = 0; k < 5; k += 1) b += circle(64, y - 2 - k * 2.6, 1.3, "#1c1030");
    // the string of lanterns
    b += path("M-4 14 Q80 44 160 22 Q240 2 324 30", "none", `stroke="#2a1d3a" stroke-width="0.8"`);
    for (let i = 0; i <= 10; i += 1) {
        const t = i / 10;
        const x = -4 + t * 328;
        let ly;
        if (t < 0.5) {
            const u = t * 2;
            ly = (1 - u) * (1 - u) * 14 + 2 * (1 - u) * u * 44 + u * u * 22;
        } else {
            const u = (t - 0.5) * 2;
            ly = (1 - u) * (1 - u) * 22 + 2 * (1 - u) * u * 2 + u * u * 30;
        }
        b += line(x, ly, x, ly + 4, "#2a1d3a", 0.6);
        b += ellipse(x, ly + 10, 5.5, 7, "#e0402e");
        b += ellipse(x - 1.6, ly + 9, 1.6, 4.5, "#ff9a6a", `opacity="0.7"`);
        b += rect(x - 3, ly + 3, 6, 1.6, "#1c1030") + rect(x - 3, ly + 16.4, 6, 1.6, "#1c1030");
    }
    // the river at night
    b += rect(0, 120, W, 60, `url(#${id}-water)`);
    b += reflections(r, { x0: 0, x1: W, y0: 122, y1: 170, colors: ["#ffd28a", "#8fd8ff", "#ef5a3c"], count: 26 });
    b += glints(r, { cx: 160, y0: 124, y1: 172, spread: 30, color: "#fbe9c4", count: 10 });
    return svg(id, defs, b);
}

function lasVegas() {
    const id = "las-vegas";
    const r = seeded(505);
    const defs =
        gradient(`${id}-sky`, [[0, "#12061f"], [0.55, "#3a0f4a"], [1, "#9a2c6c"]]) +
        gradient(`${id}-road`, [[0, "#1c0a26"], [1, "#07030c"]]) +
        radial(`${id}-neon`, "#ff4fd8", 0.5);
    let b = rect(0, 0, W, H, `url(#${id}-sky)`);
    b += stars(r, 18, 40, "#ffd8f4");
    b += poly([[-4, 112], [30, 88], [62, 100], [104, 80], [150, 104], [196, 86], [240, 102], [286, 84], [324, 100], [324, 112]], "#4a1d58");
    b += skyline(r, { base: 132, minH: 30, maxH: 84, minW: 14, maxW: 30, gap: 2, fill: "#1a0b2a", lit: ["#ffcf6a", "#ff7fd8", "#7fe8ff"], litShare: 0.4 });
    // neon edges on three towers
    b += rect(120, 56, 26, 76, "none", `stroke="#ff4fd8" stroke-width="1.2"`);
    b += rect(206, 64, 22, 68, "none", `stroke="#4fe0ff" stroke-width="1.2"`);
    b += poly([[206, 64], [217, 52], [228, 64]], "none", `stroke="#4fe0ff" stroke-width="1.2"`);
    b += rect(250, 80, 30, 52, "none", `stroke="#ffd84a" stroke-width="1"`);
    // the star sign on its pole
    b += circle(66, 52, 30, `url(#${id}-neon)`);
    b += rect(64, 70, 4, 62, "#2a1440");
    const star = (cx, cy, ro, ri) => {
        const pts = [];
        for (let k = 0; k < 10; k += 1) {
            const a = -Math.PI / 2 + k * Math.PI / 5;
            const rr = k % 2 === 0 ? ro : ri;
            pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
        }
        return pts;
    };
    b += poly(star(66, 52, 20, 8.5), "#ff4fa8", `opacity="0.35"`);
    b += poly(star(66, 52, 20, 8.5), "none", `stroke="#ffd84a" stroke-width="2"`);
    b += poly(star(66, 52, 12, 5), "none", `stroke="#ffffff" stroke-width="0.8"`);
    for (let k = 0; k < 9; k += 1) b += circle(48 + k * 4.5, 80, 1.3, k % 2 ? "#ffd84a" : "#ff4fd8");
    // palms
    b += palm(16, 140, 46, 6, "#0e0418");
    b += palm(302, 140, 50, -8, "#0e0418");
    // the Strip: car light trails
    b += rect(0, 132, W, 48, `url(#${id}-road)`);
    for (let k = 0; k < 7; k += 1) {
        const y = 140 + k * 5 + r() * 2;
        b += rect(r() * 60, y, 200 + r() * 80, 0.9, k % 2 ? "#ff5a4a" : "#fff0d0", `opacity="${n(0.5 + r() * 0.4)}"`);
    }
    b += reflections(r, { x0: 100, x1: 290, y0: 134, y1: 160, colors: ["#ff7fd8", "#7fe8ff", "#ffcf6a"], count: 14 });
    return svg(id, defs, b);
}

function jakarta() {
    const id = "jakarta";
    const r = seeded(606);
    const defs =
        gradient(`${id}-sky`, [[0, "#1d0a12"], [0.45, "#6a1a1e"], [0.78, "#d8501e"], [1, "#f6a03c"]]) +
        gradient(`${id}-water`, [[0, "#6a2414"], [1, "#160606"]]) +
        gradient(`${id}-lava`, [[0, "#ffd06a"], [1, "#ff4a10", 0]]) +
        radial(`${id}-glow`, "#ff7a2a", 0.7);
    let b = rect(0, 0, W, H, `url(#${id}-sky)`);
    b += circle(76, 78, 11, "#ffb070", `opacity="0.85"`);
    // smoke rising from the crater
    for (let k = 0; k < 7; k += 1) {
        b += ellipse(196 - k * 9, 44 - k * 6, 9 + k * 2.4, 5 + k * 1.4, "#3a1a1c", `opacity="${n(0.55 - k * 0.05)}"`);
    }
    // the volcano
    b += circle(196, 52, 40, `url(#${id}-glow)`);
    b += poly([[112, 114], [184, 52], [208, 52], [290, 114]], "#35130f");
    b += poly([[184, 52], [208, 52], [222, 66], [196, 60], [172, 66]], "#4a1a12");
    b += ellipse(196, 52, 12, 2.6, "#ffb04a");
    b += path("M192 54 Q186 74 176 96 L180 96 Q190 76 196 56 Z", `url(#${id}-lava)`);
    b += path("M201 54 Q212 78 224 100 L220 100 Q208 78 199 56 Z", `url(#${id}-lava)`);
    // the monument with its golden flame
    b += rect(40, 106, 40, 8, "#e6d8c0") + rect(46, 100, 28, 6, "#ddcfb6");
    b += poly([[56, 100], [58.5, 44], [61.5, 44], [64, 100]], "#efe4cf");
    b += rect(55, 40, 10, 4, "#d8c9ae");
    b += path("M60 22 Q66 30 63 40 L57 40 Q54 31 60 22 Z", "#ffc23a");
    b += path("M60 28 Q63 33 61.5 39 L58.5 39 Q57 33 60 28 Z", "#fff0b0");
    // the city
    b += skyline(r, { x0: 84, x1: 330, base: 118, minH: 12, maxH: 50, minW: 9, maxW: 20, fill: "#2a0d10", lit: "#ffc46a", litShare: 0.3 });
    b += rect(0, 114, 84, 4, "#2a0d10");
    b += rect(0, 118, W, 62, `url(#${id}-water)`);
    b += glints(r, { cx: 76, y0: 120, y1: 168, spread: 30, color: "#ffb070", count: 12 });
    b += reflections(r, { x0: 150, x1: 250, y0: 120, y1: 160, colors: ["#ff8a3a"], count: 12 });
    b += palm(10, 168, 54, 8, "#120404");
    b += palm(306, 170, 58, -10, "#120404");
    return svg(id, defs, b);
}

function toronto() {
    const id = "toronto";
    const r = seeded(707);
    const defs =
        gradient(`${id}-sky`, [[0, "#0c1a38"], [0.55, "#2f4f86"], [0.85, "#b8a0c0"], [1, "#f2b98a"]]) +
        gradient(`${id}-lake`, [[0, "#3a5486"], [1, "#0a1428"]]);
    let b = rect(0, 0, W, H, `url(#${id}-sky)`);
    b += stars(r, 16, 36);
    b += skyline(r, { base: 118, minH: 14, maxH: 56, minW: 9, maxW: 22, fill: "#18264a", lit: ["#ffe0a0", "#a8d8ff"], litShare: 0.34 });
    // the dome
    b += path("M206 118 Q236 84 266 118 Z", "#2a3a66");
    b += path("M212 118 Q236 92 260 118", "none", `stroke="#3e5288" stroke-width="0.8"`);
    b += path("M220 118 Q236 100 252 118", "none", `stroke="#3e5288" stroke-width="0.8"`);
    // the needle tower, lit, standing clear of the skyline
    b += poly([[139, 118], [146.6, 54], [153.4, 54], [161, 118]], "#2e3e6a");
    b += poly([[150, 54], [153.4, 54], [161, 118], [150, 118]], "#3a4c7e");
    b += ellipse(150, 58, 14, 6.5, "#34467a");
    b += ellipse(150, 55, 11, 3.2, "#3e5288");
    b += rect(136.5, 58, 27, 2.2, "#ffd98a");
    b += rect(146, 30, 8, 24, "#2e3e6a");
    b += ellipse(150, 34, 5.5, 3, "#3e5288");
    b += rect(149, 2, 2, 30, "#2e3e6a");
    b += circle(150, 3, 1.5, "#ff5a5a");
    // lake
    b += rect(0, 118, W, 62, `url(#${id}-lake)`);
    b += reflections(r, { x0: 0, x1: W, y0: 120, y1: 166, colors: ["#ffe0a0", "#a8d8ff"], count: 24 });
    b += rect(147, 120, 6, 50, "#ffd98a", `opacity="0.12"`);
    // a sailboat
    b += path("M48 140 L80 140 L74 146 L54 146 Z", "#e8e4dc");
    b += poly([[64, 106], [64, 138], [82, 138]], "#f4efe6") + poly([[62, 110], [62, 138], [48, 138]], "#d8d2c6");
    b += line(63, 104, 63, 140, "#4a4a5a", 0.8);
    // maple leaves drifting
    const leaf = (x, y, s, c) =>
        path(`M${n(x)} ${n(y - 5 * s)} L${n(x + 1.5 * s)} ${n(y - 2 * s)} L${n(x + 4.5 * s)} ${n(y - 3 * s)} L${n(x + 3 * s)} ${n(y)} ` +
            `L${n(x + 5 * s)} ${n(y + 1 * s)} L${n(x + 1 * s)} ${n(y + 2 * s)} L${n(x)} ${n(y + 5 * s)} L${n(x - 1 * s)} ${n(y + 2 * s)} ` +
            `L${n(x - 5 * s)} ${n(y + 1 * s)} L${n(x - 3 * s)} ${n(y)} L${n(x - 4.5 * s)} ${n(y - 3 * s)} L${n(x - 1.5 * s)} ${n(y - 2 * s)} Z`, c);
    b += leaf(282, 30, 1.6, "#e0503a") + leaf(298, 58, 1.1, "#f08a3a") + leaf(266, 70, 0.9, "#c83a2a");
    return svg(id, defs, b);
}

function cairo() {
    const id = "cairo";
    const r = seeded(808);
    const defs =
        gradient(`${id}-sky`, [[0, "#0a0f26"], [0.6, "#23264d"], [0.86, "#5a4a6a"], [1, "#c08a5a"]]) +
        gradient(`${id}-nile`, [[0, "#26325a"], [1, "#080d20"]]) +
        gradient(`${id}-sand`, [[0, "#a2784a"], [1, "#4a3018"]]) +
        radial(`${id}-moon`, "#fff4d6", 0.55);
    let b = rect(0, 0, W, H, `url(#${id}-sky)`);
    b += stars(r, 40, 80, "#fff6e0");
    b += circle(246, 36, 40, `url(#${id}-moon)`) + circle(246, 36, 15, "#fff3d2");
    // a minaret skyline far off
    b += skyline(r, { x0: 252, x1: 330, base: 116, minH: 6, maxH: 14, minW: 8, maxW: 14, fill: "#2a2440", roofs: false });
    b += rect(276, 90, 3, 26, "#2a2440") + poly([[275, 90], [277.5, 82], [280, 90]], "#2a2440");
    b += path("M286 106 Q294 96 302 106 Z", "#2a2440");
    // three pyramids, the moon on their left faces
    const pyramid = (left, apexX, apexY, right, base) =>
        poly([[left, base], [apexX, apexY], [apexX, base]], "#d9b47a") +
        poly([[apexX, apexY], [right, base], [apexX, base]], "#86663f");
    b += pyramid(48, 120, 58, 192, 118);
    b += pyramid(150, 196, 78, 242, 118);
    b += pyramid(220, 246, 94, 272, 118);
    b += path("M-4 118 Q60 108 130 116 Q200 124 324 112 L324 130 L-4 130 Z", `url(#${id}-sand)`);
    // the Nile
    b += rect(0, 128, W, 52, `url(#${id}-nile)`);
    b += glints(r, { cx: 246, y0: 130, y1: 172, spread: 40, color: "#fff0cc", count: 14 });
    // a felucca
    b += path("M232 150 Q252 156 274 150 L270 156 L238 156 Z", "#1a1420");
    b += poly([[254, 104], [276, 148], [254, 148]], "#efe6d2");
    b += line(254, 100, 254, 150, "#3a2a2a", 0.9);
    b += line(240, 122, 280, 102, "#3a2a2a", 0.7);
    // palms on the near bank
    b += palm(18, 160, 50, 6, "#0c0e1a");
    b += palm(40, 166, 38, -4, "#0c0e1a");
    b += rect(-4, 162, 70, 20, "#0c0e1a");
    return svg(id, defs, b);
}

function dubai() {
    const id = "dubai";
    const r = seeded(909);
    const defs =
        gradient(`${id}-sky`, [[0, "#0b1a3d"], [0.5, "#2d3f78"], [0.8, "#c57a6a"], [1, "#f6b46a"]]) +
        gradient(`${id}-cloud`, [[0, "#f6d0bc"], [1, "#8a6c96"]]) +
        radial(`${id}-sun`, "#ffd890");
    let b = rect(0, 0, W, H, `url(#${id}-sky)`);
    b += stars(r, 24, 40);
    b += circle(58, 100, 44, `url(#${id}-sun)`) + circle(58, 100, 12, "#ffe2a6");
    // towers standing out of the clouds
    const tower = (x, w, top, fill, lit) =>
        rect(x, top, w, 120 - top, fill) +
        lights(r, { x0: x + 2, x1: x + w - 2, y0: top + 4, y1: 118, share: 0.32, color: lit, dy: 5 });
    b += tower(96, 16, 72, "#1e2c54", "#ffd27a");
    b += poly([[96, 72], [104, 62], [112, 72]], "#1e2c54");
    b += tower(226, 18, 60, "#1a2850", "#ffd27a");
    b += rect(234, 48, 2, 12, "#1a2850");
    b += tower(262, 14, 84, "#22305a", "#ffe0a0");
    b += tower(30, 14, 92, "#22305a", "#ffe0a0");
    // the supertall, centre
    b += poly([[154, 130], [157, 82], [161, 82], [162, 58], [165, 58], [166, 34], [168, 34], [169.5, 6], [171, 34], [173, 34], [174, 58], [177, 58], [178, 82], [182, 82], [185, 130]], "#16244a");
    b += poly([[169.5, 6], [171, 34], [173, 34], [174, 58], [177, 58], [178, 82], [182, 82], [185, 130], [170, 130]], "#1e3060");
    for (let y = 40; y < 128; y += 6) b += rect(170.5, y, 1, 3, "#ffd27a", `opacity="0.8"`);
    b += circle(169.5, 6, 1.1, "#ffe8b0");
    // the sea of cloud
    const puff = (cx, cy, rx, ry, c) => ellipse(cx, cy, rx, ry, c);
    for (let k = 0; k < 12; k += 1) {
        b += puff(k * 30 - 6 + r() * 8, 116 + r() * 6, 24 + r() * 10, 10 + r() * 4, "#b88a9e");
    }
    b += rect(0, 120, W, 60, `url(#${id}-cloud)`);
    for (let k = 0; k < 14; k += 1) {
        b += puff(k * 25 - 6 + r() * 8, 128 + r() * 8, 20 + r() * 10, 7 + r() * 4, "#f2c8b4", `opacity="0.85"`);
    }
    for (let k = 0; k < 10; k += 1) {
        b += puff(k * 36 + r() * 10, 158 + r() * 10, 26 + r() * 10, 9 + r() * 4, "#d8a8b4", `opacity="0.7"`);
    }
    return svg(id, defs, b);
}

function shanghai() {
    const id = "shanghai";
    const r = seeded(1010);
    const defs =
        gradient(`${id}-sky`, [[0, "#08102a"], [0.6, "#1d1f52"], [1, "#4a2a6e"]]) +
        gradient(`${id}-river`, [[0, "#2a2a64"], [1, "#070a1c"]]) +
        radial(`${id}-pearl`, "#ff5aa0", 0.65);
    let b = rect(0, 0, W, H, `url(#${id}-sky)`);
    b += stars(r, 22, 40);
    b += skyline(r, { base: 112, minH: 16, maxH: 58, minW: 9, maxW: 22, fill: "#141a40", lit: ["#7fe8ff", "#ffd28a"], litShare: 0.36 });
    // the twisting tower and the notched tower
    b += poly([[196, 112], [200, 30], [206, 18], [212, 30], [216, 112]], "#1c2252");
    b += path("M200 30 Q206 70 212 112", "none", `stroke="#8fd8ff" stroke-width="0.8" opacity="0.7"`);
    b += poly([[236, 112], [238, 34], [256, 34], [258, 112]], "#1a2048");
    b += poly([[242, 38], [252, 38], [250, 46], [244, 46]], "#2a2a64");
    b += line(237, 34, 237, 112, "#7fe8ff", 0.6, `opacity="0.6"`);
    // the tower of pearls
    b += line(80, 112, 92, 74, "#2a2a5a", 2.4) + line(104, 112, 92, 74, "#2a2a5a", 2.4);
    b += rect(90.5, 22, 3, 92, "#2a2a5a");
    b += circle(92, 74, 24, `url(#${id}-pearl)`);
    b += circle(92, 74, 11, "#e2427e") + circle(88.5, 70.5, 3.5, "#ff9ac0", `opacity="0.8"`);
    b += circle(92, 46, 7, "#e2427e") + circle(90, 44, 2.2, "#ff9ac0", `opacity="0.8"`);
    b += circle(92, 30, 3, "#e2427e");
    b += rect(91.4, 6, 1.2, 22, "#2a2a5a");
    for (let k = 0; k < 9; k += 1) b += rect(83 + k * 2, 59, 1, 2, "#ffd28a");
    // the river
    b += rect(0, 112, W, 68, `url(#${id}-river)`);
    b += reflections(r, { x0: 0, x1: W, y0: 114, y1: 168, colors: ["#7fe8ff", "#ffd28a", "#ff5aa0"], count: 30 });
    // the old waterfront, near, at the edges
    const front = (x0, x1) => {
        const f = rect(x0, 146, x1 - x0, 34, "#241c30");
        const lit = new Batch();
        for (let x = x0 + 3; x < x1 - 4; x += 7) {
            lit.addPath("#ffcf7a", 0.85, `M${n(x)} 160V154Q${n(x + 2.2)} 151 ${n(x + 4.4)} 154V160z`);
            lit.add("#ffcf7a", 0.6, x, 166, 4.4, 4);
        }
        return f + lit.svg();
    };
    b += front(-4, 70) + front(250, 324);
    b += rect(26, 136, 14, 10, "#241c30") + path("M24 136 Q33 124 42 136 Z", "#241c30");
    return svg(id, defs, b);
}

function paris() {
    const id = "paris";
    const r = seeded(1111);
    const defs =
        gradient(`${id}-sky`, [[0, "#22193f"], [0.5, "#6a3a78"], [0.82, "#d07a8a"], [1, "#f6c2a0"]]);
    let b = rect(0, 0, W, H, `url(#${id}-sky)`);
    b += stars(r, 14, 30);
    b += crescent(66, 32, 9, 0.62, "#fff1d8");
    b += skyline(r, { base: 122, minH: 8, maxH: 22, minW: 10, maxW: 22, fill: "#4a3460", roofs: false });
    // the iron lattice tower
    const tower = [[194, 124], [207, 98], [212, 80], [216, 54], [218.5, 30], [220, 12], [221.5, 30], [224, 54], [228, 80], [233, 98], [246, 124]];
    b += poly(tower, "#2a1e3c");
    b += path("M203 124 Q220 104 237 124 Z", "#7a4a7a");
    b += rect(203, 96, 34, 3, "#2a1e3c") + rect(209.5, 78, 21, 2.5, "#2a1e3c") + rect(214.5, 52, 11, 2, "#2a1e3c");
    let lattice = "";
    for (let y = 58; y < 96; y += 5) {
        const half = 3 + (y - 54) * 0.3;
        lattice += `M${n(220 - half)} ${y}L${n(220 + half)} ${y + 5}M${n(220 + half)} ${y}L${n(220 - half)} ${y + 5}`;
    }
    b += path(lattice, "none", `stroke="#4a3460" stroke-width="0.5"`);
    b += line(220, 12, 220, 4, "#2a1e3c", 1);
    // rooftops: zinc mansards, dormers, chimney pots
    let x = -6;
    while (x < W) {
        const w = 34 + r() * 22;
        const top = 124 + r() * 12;
        b += rect(x, top + 10, w, H - top, "#3a2f52");
        b += poly([[x, top + 10], [x + 5, top], [x + w - 5, top], [x + w, top + 10]], "#5c6a8a");
        const parts = new Batch();
        for (let d = x + 8; d < x + w - 9; d += 11) {
            parts.add("#4a5672", 1, d, top + 2, 6, 7);
            parts.add(r() < 0.65 ? "#ffd49a" : "#2a2440", 1, d + 1.3, top + 4, 3.4, 4.6);
        }
        const chimneys = 1 + Math.floor(r() * 3);
        for (let c = 0; c < chimneys; c += 1) {
            const cx = x + 6 + r() * (w - 14);
            parts.add("#4a3a56", 1, cx, top - 7, 6, 8);
            parts.add("#8a5a4a", 1, cx + 0.8, top - 10, 1.6, 3);
            parts.add("#8a5a4a", 1, cx + 3.4, top - 10, 1.6, 3);
        }
        b += parts.svg();
        const panes = new Batch();
        for (let wy = top + 16; wy < H - 4; wy += 9) {
            for (let wx = x + 5; wx < x + w - 6; wx += 8) {
                if (r() < 0.55) panes.add("#ffcf8a", 0.6 + r() * 0.4, wx, wy, 3.4, 5);
            }
        }
        b += panes.svg();
        x += w + 1;
    }
    return svg(id, defs, b);
}

function rio() {
    const id = "rio";
    const r = seeded(1212);
    const defs =
        gradient(`${id}-sky`, [[0, "#1a0f3a"], [0.45, "#6a2a7a"], [0.75, "#e0507a"], [1, "#ffb05a"]]) +
        gradient(`${id}-bay`, [[0, "#6a2a6a"], [1, "#1a0c30"]]);
    let b = rect(0, 0, W, H, `url(#${id}-sky)`);
    b += stars(r, 16, 34);
    // the ridges and the two domed peaks
    b += poly([[-4, 112], [20, 78], [44, 66], [70, 84], [96, 112]], "#2a1240");
    b += path("M150 112 C150 70 176 46 192 46 C208 46 218 70 218 112 Z", "#2c1444");
    b += path("M108 112 C110 92 122 84 130 84 C140 84 146 96 146 112 Z", "#2c1444");
    b += line(130, 85, 192, 47, "#1a0a28", 0.6);
    b += rect(158, 63, 5, 3.4, "#ffd84a");
    b += rect(250, 104, 74, 8, "#2a1240");
    b += skyline(r, { x0: 222, x1: 330, base: 112, minH: 8, maxH: 26, minW: 8, maxW: 14, fill: "#2a1240", lit: "#ffd28a", litShare: 0.4 });
    // the bay
    b += rect(0, 112, W, 30, `url(#${id}-bay)`);
    b += glints(r, { cx: 186, y0: 114, y1: 140, spread: 60, color: "#ffb05a", count: 10 });
    // the beach and the wave pavement
    b += rect(0, 140, W, 12, "#e2a874");
    b += rect(0, 152, W, 28, "#1c1222");
    const wave = (y) => {
        let d = `M-4 ${y}`;
        for (let x = -4; x < W + 16; x += 16) {
            d += ` Q${x + 4} ${y - 6} ${x + 8} ${y} Q${x + 12} ${y + 6} ${x + 16} ${y}`;
        }
        return d;
    };
    b += path(wave(160), "none", `stroke="#f6efe6" stroke-width="2.2"`);
    b += path(wave(173), "none", `stroke="#f6efe6" stroke-width="2.2" opacity="0.6"`);
    // festoon lights and confetti
    const colors = ["#ffd84a", "#ff4fa8", "#4fe0ff", "#8aff5a", "#ff8a3a"];
    b += path("M-4 10 Q80 40 160 14 Q240 -8 324 24", "none", `stroke="#2a1430" stroke-width="0.7"`);
    for (let k = 0; k < 22; k += 1) {
        const t = k / 21;
        const xx = -4 + t * 328;
        const yy = t < 0.5
            ? (1 - t * 2) ** 2 * 10 + 2 * (1 - t * 2) * (t * 2) * 40 + (t * 2) ** 2 * 14
            : (1 - (t - 0.5) * 2) ** 2 * 14 + 2 * (1 - (t - 0.5) * 2) * ((t - 0.5) * 2) * -8 + ((t - 0.5) * 2) ** 2 * 24;
        b += circle(xx, yy + 2.4, 2, colors[k % colors.length]);
    }
    for (let k = 0; k < 40; k += 1) {
        const cx = r() * W;
        const cy = 20 + r() * 80;
        b += rect(cx, cy, 2.6, 1.2, colors[k % colors.length], `opacity="0.85" transform="rotate(${Math.round(r() * 180)} ${n(cx)} ${n(cy)})"`);
    }
    b += palm(12, 152, 52, 6, "#140a1c");
    b += palm(300, 152, 46, -6, "#140a1c");
    return svg(id, defs, b);
}

function istanbul() {
    const id = "istanbul";
    const r = seeded(1313);
    const defs =
        gradient(`${id}-sky`, [[0, "#24184a"], [0.5, "#7a3a5a"], [0.8, "#e07b4a"], [1, "#f7c46a"]]) +
        gradient(`${id}-strait`, [[0, "#7a4a5a"], [1, "#160e2a"]]) +
        radial(`${id}-sun`, "#ffd890");
    let b = rect(0, 0, W, H, `url(#${id}-sky)`);
    b += circle(268, 100, 50, `url(#${id}-sun)`) + circle(268, 100, 14, "#ffe2a0");
    b += skyline(r, { x0: 190, x1: 330, base: 114, minH: 6, maxH: 18, minW: 9, maxW: 16, fill: "#3a2040", roofs: false });
    // the domed mosque and its minarets
    const fill = "#2a1630";
    b += rect(44, 92, 120, 22, fill);
    b += path("M76 92 Q104 52 132 92 Z", fill);
    b += path("M58 96 Q70 80 82 96 Z", fill) + path("M126 96 Q138 80 150 96 Z", fill);
    b += path("M88 84 Q96 74 104 84 Z", fill) + path("M104 84 Q112 74 120 84 Z", fill);
    b += line(104, 60, 104, 50, fill, 1.2) + circle(104, 49, 1.4, "#ffd27a");
    let arcade = "";
    for (let k = 0; k < 14; k += 1) {
        const x = 48 + k * 8.4;
        arcade += `M${n(x)} 106Q${n(x + 2.2)} 102 ${n(x + 4.4)} 106V110H${n(x)}z`;
    }
    b += path(arcade, "#ffcf7a", `opacity="0.7"`);
    const minaret = (x, top) =>
        rect(x - 1.8, top, 3.6, 114 - top, fill) + poly([[x - 2.2, top], [x, top - 12], [x + 2.2, top]], fill) +
        rect(x - 3, top + 14, 6, 1.6, fill) + rect(x - 3, top + 28, 6, 1.6, fill);
    b += minaret(36, 48) + minaret(172, 48) + minaret(56, 60) + minaret(152, 60);
    // the round tower, right
    b += rect(246, 64, 16, 50, "#2e1a34");
    b += poly([[244, 64], [254, 38], [264, 64]], "#2e1a34");
    b += rect(244, 70, 20, 3, "#2e1a34");
    for (let k = 0; k < 4; k += 1) b += rect(248.5 + k * 3.4, 76, 1.8, 4, "#ffcf7a", `opacity="0.8"`);
    // the strait, a ferry, gulls
    b += rect(0, 114, W, 66, `url(#${id}-strait)`);
    b += glints(r, { cx: 268, y0: 116, y1: 170, spread: 48, color: "#ffd08a", count: 16 });
    b += path("M190 146 L250 146 L244 154 L196 154 Z", "#f0ebe2");
    b += rect(200, 138, 38, 8, "#f6f2ea") + rect(212, 132, 14, 6, "#f6f2ea");
    for (let k = 0; k < 6; k += 1) b += rect(203 + k * 6, 140, 3, 3, "#3a5a8a");
    b += rect(218, 126, 3, 6, "#c23a2a");
    const gull = (x, y, s) => path(`M${n(x - 4 * s)} ${n(y)} Q${n(x - 2 * s)} ${n(y - 2.4 * s)} ${n(x)} ${n(y)} Q${n(x + 2 * s)} ${n(y - 2.4 * s)} ${n(x + 4 * s)} ${n(y)}`, "none", `stroke="#2a1630" stroke-width="0.9"`);
    b += gull(190, 40, 1.4) + gull(208, 52, 1) + gull(226, 34, 1.2) + gull(30, 26, 1);
    return svg(id, defs, b);
}

function venice() {
    const id = "venice";
    const r = seeded(1414);
    const defs =
        gradient(`${id}-sky`, [[0, "#0e0820"], [0.6, "#2a1440"], [1, "#5a2a5a"]]) +
        gradient(`${id}-canal`, [[0, "#3a2050"], [1, "#0c0618"]]) +
        radial(`${id}-moon`, "#fff0d0", 0.5);
    let b = rect(0, 0, W, H, `url(#${id}-sky)`);
    b += stars(r, 36, 70);
    b += circle(74, 34, 30, `url(#${id}-moon)`) + circle(74, 34, 11, "#fff2d6");
    // the masquerade mask, drawn in gold in the sky
    b += path("M150 30 Q160 20 172 26 Q178 30 184 26 Q196 20 206 30 Q200 44 186 42 Q180 40 178 36 Q176 40 170 42 Q156 44 150 30 Z",
        "none", `stroke="#e8c56a" stroke-width="1.6"`);
    b += ellipse(166, 32, 6, 3.4, "none", `stroke="#e8c56a" stroke-width="1"`);
    b += ellipse(190, 32, 6, 3.4, "none", `stroke="#e8c56a" stroke-width="1"`);
    b += path("M206 30 Q216 24 222 14 M206 30 Q218 28 226 22", "none", `stroke="#e8c56a" stroke-width="0.9"`);
    // the bell tower
    b += rect(250, 34, 16, 90, "#2a1a30");
    for (let k = 0; k < 3; k += 1) b += path(`M${253 + k * 4} 46 Q${254.5 + k * 4} 42 ${256 + k * 4} 46 L${256 + k * 4} 52 L${253 + k * 4} 52 Z`, "#ffcf7a", `opacity="0.7"`);
    b += poly([[248, 34], [258, 12], [268, 34]], "#2a1a30");
    b += circle(258, 10, 1.4, "#e8c56a");
    // palazzi either side of the canal
    const palazzo = (x0, x1, top) => {
        const p = rect(x0, top, x1 - x0, 150 - top, "#2e1c36");
        const arches = new Batch();
        for (let y = top + 6; y < 140; y += 13) {
            for (let x = x0 + 4; x < x1 - 6; x += 8) {
                arches.addPath(r() < 0.6 ? "#ffcf7a" : "#1a0e22", 0.85,
                    `M${n(x)} ${n(y + 8)}V${n(y + 3)}Q${n(x + 2.2)} ${n(y - 0.5)} ${n(x + 4.4)} ${n(y + 3)}V${n(y + 8)}z`);
            }
            arches.add("#3e2a46", 1, x0, y + 9, x1 - x0, 1);
        }
        return p + arches.svg();
    };
    b += palazzo(-4, 58, 66) + palazzo(58, 104, 82);
    b += palazzo(214, 250, 78) + palazzo(266, 324, 62);
    // the bridge
    b += path("M96 132 Q160 92 224 132 L224 140 Q160 104 96 140 Z", "#3a2a3e");
    for (let x = 108; x < 214; x += 6) {
        const t = (x - 96) / 128;
        const y = (1 - t) * (1 - t) * 132 + 2 * (1 - t) * t * 92 + t * t * 132;
        b += rect(x, y - 5, 1, 5, "#3a2a3e");
    }
    b += path("M100 128 Q160 88 220 128", "none", `stroke="#3a2a3e" stroke-width="1"`);
    // the canal and a gondola
    b += rect(0, 140, W, 40, `url(#${id}-canal)`);
    b += reflections(r, { x0: 0, x1: W, y0: 142, y1: 176, colors: ["#ffcf7a"], count: 20 });
    b += path("M118 160 Q160 168 210 156 Q214 154 216 150 Q212 160 206 162 Q160 172 120 164 Z", "#08040e");
    b += path("M214 150 L220 146 L218 152 Z", "#c8a24a");
    b += rect(146, 150, 2, 10, "#08040e") + circle(147, 148, 2, "#08040e");
    b += line(142, 172, 150, 146, "#08040e", 0.9);
    return svg(id, defs, b);
}

function monaco() {
    const id = "monaco";
    const r = seeded(1515);
    const defs =
        gradient(`${id}-sky`, [[0, "#1d3d6b"], [0.6, "#6a8ac0"], [0.9, "#f0c090"], [1, "#f6d4a8"]]) +
        gradient(`${id}-sea`, [[0, "#3a6a9a"], [1, "#0e2a52"]]) +
        radial(`${id}-sun`, "#fff0c8");
    let b = rect(0, 0, W, H, `url(#${id}-sky)`);
    b += circle(204, 64, 44, `url(#${id}-sun)`) + circle(204, 64, 11, "#fff6dc");
    // the rock and its palace, left
    b += path("M-4 180 L-4 70 Q20 62 48 66 Q70 70 86 92 L104 116 L104 180 Z", "#7a5a4e");
    b += path("M-4 180 L-4 96 Q30 98 60 112 L104 130 L104 180 Z", "#5a4038");
    b += rect(10, 52, 56, 16, "#efe4d2") + rect(16, 44, 10, 8, "#efe4d2") + rect(48, 46, 10, 6, "#efe4d2");
    const palace = new Batch();
    for (let x = 12; x < 64; x += 5) palace.add("#c8a07a", 1, x, 56, 2, 3.5);
    for (let x = 10; x < 66; x += 6) palace.add("#efe4d2", 1, x, 50, 3, 2);
    b += palace.svg();
    // the town climbing the hill, right
    b += path("M190 116 Q240 70 324 60 L324 120 L190 120 Z", "#6a7a5a");
    const colors = ["#f4e6d0", "#f0c8a8", "#e8d8b8", "#f6efe2", "#e6b89a"];
    const town = new Batch();
    const trim = new Batch();
    for (let k = 0; k < 40; k += 1) {
        const x = 196 + r() * 124;
        const yTop = 118 - (x - 190) * 0.42 + r() * 30;
        if (yTop > 116) continue;
        const w = 8 + r() * 8;
        const h = 8 + r() * 10;
        town.add(colors[k % colors.length], 1, x, yTop, w, h);
        trim.add("#c86a4a", 1, x, yTop, w, 1.6);
        trim.add("#4a6a8a", 1, x + 2, yTop + 4, 2, 2.6);
        trim.add("#4a6a8a", 1, x + w - 4, yTop + 4, 2, 2.6);
    }
    b += town.svg() + trim.svg();
    // the sea and the yachts
    b += rect(0, 116, W, 64, `url(#${id}-sea)`);
    b += glints(r, { cx: 204, y0: 118, y1: 176, spread: 70, color: "#fff6dc", count: 20 });
    const yacht = (x, y, len) =>
        path(`M${n(x)} ${n(y)} L${n(x + len)} ${n(y)} Q${n(x + len + 4)} ${n(y)} ${n(x + len - 2)} ${n(y + 5)} L${n(x + 4)} ${n(y + 5)} Z`, "#f6f8fa") +
        rect(x + len * 0.25, y - 4, len * 0.5, 4, "#eef2f6") +
        rect(x + len * 0.32, y - 2.6, len * 0.36, 1.4, "#2a4a7a") +
        rect(x + len * 0.42, y - 7, len * 0.2, 3, "#eef2f6");
    b += yacht(112, 128, 34) + yacht(156, 134, 28) + yacht(118, 146, 40) + yacht(262, 140, 30) + yacht(284, 126, 22);
    for (const [x, y] of [[118, 128], [162, 134], [270, 140]]) b += line(x + 8, y - 22, x + 8, y - 6, "#d8dee6", 0.7);
    return svg(id, defs, b);
}

function manhattan() {
    const id = "manhattan";
    const r = seeded(1616);
    const defs =
        gradient(`${id}-sky`, [[0, "#04060e"], [0.6, "#0e1630"], [1, "#2a3460"]]) +
        gradient(`${id}-floor`, [[0, "#14141c"], [1, "#050508"]]) +
        gradient(`${id}-gold`, [[0, "#f5dda0"], [0.5, "#c9a24a"], [1, "#8a6a2a"]], false);
    let b = rect(0, 0, W, H, `url(#${id}-sky)`);
    b += stars(r, 20, 30);
    b += skyline(r, { base: 140, minH: 30, maxH: 70, minW: 8, maxW: 16, fill: "#0e1530", lit: "#c8d4ff", litShare: 0.18 });
    // the stepped tower with its mast
    b += rect(196, 52, 30, 90, "#16204a") + rect(201, 40, 20, 14, "#16204a") + rect(205, 30, 12, 12, "#16204a");
    b += rect(209, 16, 4, 16, "#16204a") + rect(210.4, 4, 1.2, 12, "#16204a");
    b += rect(225, 52, 1, 90, "#8aa0e0", `opacity="0.5"`) + rect(220, 40, 1, 14, "#8aa0e0", `opacity="0.5"`);
    b += circle(211, 4, 1.1, "#ff5a5a");
    b += lights(r, { x0: 199, x1: 224, y0: 56, y1: 138, share: 0.4, color: "#ffe0a0" });
    // the deco crown
    b += rect(104, 60, 28, 82, "#141c44");
    for (let k = 0; k < 5; k += 1) {
        const w = 28 - k * 5;
        const y = 60 - k * 7;
        b += path(`M${n(118 - w / 2)} ${n(y)} Q118 ${n(y - 9)} ${n(118 + w / 2)} ${n(y)} Z`, "#141c44");
        b += path(`M${n(118 - w / 2 + 2)} ${n(y - 0.5)} Q118 ${n(y - 7.5)} ${n(118 + w / 2 - 2)} ${n(y - 0.5)}`, "none", `stroke="#e8d4a0" stroke-width="0.7" opacity="0.85"`);
    }
    b += poly([[116.6, 26], [118, 6], [119.4, 26]], "#141c44");
    b += lights(r, { x0: 106, x1: 130, y0: 64, y1: 138, share: 0.45, color: "#ffe0a0" });
    b += skyline(r, { base: 150, minH: 20, maxH: 46, minW: 12, maxW: 24, gap: 1, fill: "#080c1c", lit: ["#ffe0a0", "#c8d4ff"], litShare: 0.35 });
    // the penthouse: floor and gold window frame
    b += rect(0, 148, W, 32, `url(#${id}-floor)`);
    b += rect(0, 148, W, 1.4, "#c9a24a", `opacity="0.8"`);
    b += rect(30, 162, 260, 1, "#c9a24a", `opacity="0.18"`);
    b += rect(0, 0, W, 4, `url(#${id}-gold)`);
    b += rect(0, 20, W, 2.2, `url(#${id}-gold)`);
    for (const x of [0, 106, 212, 316]) b += rect(x, 0, 4, 148, `url(#${id}-gold)`);
    for (const x of [53, 159, 265]) b += rect(x, 22, 1.4, 126, "#c9a24a", `opacity="0.55"`);
    return svg(id, defs, b);
}

// ============================================================
// THE TABLE
// ============================================================
//
// felt / feltDeep / rail are the card's little table, drawn in
// CSS over the scene. felt is the cloth the venue's table wears in
// the game (TableEnvironmentConfig's tint is that cloth under the
// lamp); VenueArtTest checks the two stay the same colour.

const VENUES = [
    ["london", london, "#1d8a4e", "#0d5a32", "#4a3a30", "rgba(255, 190, 110, 0.24)", false],
    ["sydney", sydney, "#1592ad", "#0a5a6e", "#5e5a56", "rgba(120, 200, 255, 0.24)", false],
    ["lisbon", lisbon, "#2b62c2", "#163a7a", "#6a5440", "rgba(255, 170, 100, 0.26)", false],
    ["tokyo", tokyo, "#bf2232", "#7d1218", "#5a3a34", "rgba(255, 120, 90, 0.24)", false],
    ["las-vegas", lasVegas, "#b8147a", "#6e0a48", "#4a3a44", "rgba(255, 90, 210, 0.28)", false],
    ["jakarta", jakarta, "#5b616b", "#33363d", "#5a4030", "rgba(255, 120, 50, 0.28)", false],
    ["toronto", toronto, "#18694f", "#0b3e2e", "#5a4430", "rgba(150, 200, 255, 0.24)", false],
    ["cairo", cairo, "#ad8044", "#6e4c1f", "#5a3a2c", "rgba(255, 214, 140, 0.26)", false],
    ["dubai", dubai, "#24407a", "#121f44", "#b8913e", "rgba(255, 200, 120, 0.28)", false],
    ["shanghai", shanghai, "#2fa383", "#0f5a46", "#5a3a34", "rgba(120, 240, 220, 0.24)", false],
    ["paris", paris, "#84203c", "#4a0c20", "#c49a7a", "rgba(210, 150, 255, 0.26)", false],
    ["rio", rio, "#7438cc", "#3e1a80", "#c8a050", "rgba(255, 110, 200, 0.28)", false],
    ["istanbul", istanbul, "#75923a", "#43561a", "#c8a050", "rgba(255, 196, 110, 0.28)", true],
    ["venice", venice, "#64256a", "#36103c", "#d4ac58", "rgba(232, 197, 106, 0.28)", true],
    ["monaco", monaco, "#c46e80", "#7e3a48", "#d8d8dc", "rgba(255, 240, 200, 0.30)", true],
    ["manhattan", manhattan, "#2a2a2a", "#0e0e0e", "#e8c56a", "rgba(247, 210, 80, 0.30)", true]
];

/**
 * Every venue's card art, by venue id (the stake tier's
 * `environment`). Built once, at import.
 */
export const VENUE_ART = Object.freeze(Object.fromEntries(
    VENUES.map(([id, draw, felt, feltDeep, rail, glow, gold]) => [
        id,
        Object.freeze({ id, svg: draw(), felt, feltDeep, rail, glow, gold })
    ])
));

/**
 * The art for a venue, or null. A card with no art still renders -
 * the scene is decoration, never a reason for a lobby to fail.
 *
 * @param {string} id
 */
export function venueArt(id) {
    return typeof id === "string" &&
        Object.prototype.hasOwnProperty.call(VENUE_ART, id)
        ? VENUE_ART[id]
        : null;
}

/**
 * Per-venue CSS custom properties for the cards: the little table's
 * cloth and rail, the scene's glow, and a gold frame for the top
 * venues. Only custom properties are set here; the rules that use
 * them live in the lobby and Arena sheets.
 */
export function venueCardCss() {
    return VENUES.map(([id, , felt, feltDeep, rail, glow, gold]) =>
        `.p3d-room--${id} { --p3d-felt: ${felt}; --p3d-felt-deep: ${feltDeep}; ` +
        `--p3d-felt-rail: ${rail}; --p3d-venue-glow: ${glow};` +
        (gold ? " --p3d-room-frame: rgba(247, 210, 80, 0.55); --p3d-room-active: #f7d250;" : "") +
        " }").join("\n");
}

/**
 * The strictness rule line for a venue card, shown BEFORE
 * entry (§5: strictness discovered after paying feels like
 * a trap; advertised before entry it is prestige). Null
 * while the strictness config is disabled - the shipped
 * state - and for any venue the config leaves at today's
 * rules, so cards render exactly as they do now. The lobby
 * inserts the returned text in a .p3d-room__rules element
 * (styled by VENUE_RULE_LABEL_CSS, which the lobby sheet
 * includes) only when it is non-null. Kept out of
 * venueCardCss: that sheet is custom-properties-only by
 * pinned design.
 *
 * @param {number} entryFeeUnits the venue's entry fee
 * @param {object|null} [config] venue strictness config
 * @returns {string|null}
 */
export function venueCardRuleLabel(entryFeeUnits, config = null) {
    return venueRules(entryFeeUnits, config).label;
}

/**
 * Style for the §5 strictness label element. The element
 * exists only when venueCardRuleLabel() returns text, so
 * this rule is inert while the config is disabled.
 */
export const VENUE_RULE_LABEL_CSS =
    ".p3d-room__rules { font: 700 11px/1.3 " +
    "\"Barlow Condensed\", system-ui, sans-serif;" +
    " letter-spacing: 0.08em; text-transform: uppercase;" +
    " color: var(--p3d-room-active, #f7d250); }";
