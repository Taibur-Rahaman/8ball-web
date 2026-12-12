// ============================================================
// RAIL SKINS - a rail of its own for every venue
// ============================================================
//
// 2026-12-07: "design different design on rail in different venue.
// when entry fee increase board will be more premium." Each venue
// now paints its rail (RailSkins.js) from a design in
// TableEnvironmentConfig's RAIL_DESIGNS. These checks pin:
//
//   A  every venue has a design, and no two venues share one
//   B  the ladder: plain wood at the bottom, metal inlay from the
//      middle up, precious materials only at the top
//   C  legibility: each base is drawn at the luminance the venue's
//      rail tint already had, so the rails still darken as the
//      stake rises and never sink into the room
//   D  the paint lands where it is painted: the side frames, the
//      texture placement and the clear runs between the pockets
//   E  painting (on a recording canvas double): every venue draws,
//      metal goes on the surface layer, only neon and embers glow,
//      nothing lands off the canvas, and the same venue paints the
//      same rail every time
//   F  the table: the layout matches the meshes, headless there is
//      no skin and nothing changes, and the outer band turns to
//      metal exactly where the gold inlay begins
//
// Run: node src/game3d/table/tests/RailSkinsTest.js

import {
    RAIL_SKIN, RAIL_BASES, RAIL_MOTIFS, luminance, atLuminance,
    baseColour, railSides, clearRuns, paintRailSkin, skinTransform,
    getRailSkin, seededRandom
} from "../RailSkins.js";
import {
    TABLE_ENVIRONMENTS, RAIL_DESIGNS
} from "../TableEnvironmentConfig.js";
import PoolTable from "../PoolTable.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const real = { log: console.log, warn: console.warn };

function hush(fn) {
    console.log = () => {};
    console.warn = () => {};
    try {
        return fn();
    } finally {
        console.log = real.log;
        console.warn = real.warn;
    }
}

const VENUES = Object.values(TABLE_ENVIRONMENTS)
    .sort((a, b) => a.premium - b.premium);

const table = hush(() => new PoolTable({ cueRack: false }));
const layout = table.railLayout();

console.log("\nRAIL SKINS\n");

// ============================================================
section("A. a design for every venue, none shared");
// ============================================================

check("A1 sixteen designs, one per venue, each venue pointing at its own",
    Object.keys(RAIL_DESIGNS).length === 16 &&
    VENUES.every((v) => v.railDesign === RAIL_DESIGNS[v.id]),
    VENUES.filter((v) => v.railDesign !== RAIL_DESIGNS[v.id]).map((v) => v.id).join(","));

check("A2 every design names a base and a motif the painter knows",
    VENUES.every((v) => RAIL_BASES.includes(v.railDesign.base) &&
        RAIL_MOTIFS.includes(v.railDesign.motif)),
    VENUES.filter((v) => !RAIL_BASES.includes(v.railDesign.base) ||
        !RAIL_MOTIFS.includes(v.railDesign.motif)).map((v) => v.id).join(","));

check("A3 no two venues share an inlay - sixteen venues, sixteen motifs",
    new Set(VENUES.map((v) => v.railDesign.motif)).size === 16);

const isHex = (c) => Number.isInteger(c) && c >= 0 && c <= 0xffffff;

check("A4 every colour is a real 0xRRGGBB; no finish glossier than satin " +
    "(a shiny rail mirrors the overhead lamps and washes out)",
    VENUES.every((v) => {
        const d = v.railDesign;
        return isHex(d.hue) && d.colors.every(isHex) &&
            (d.metal === undefined || isHex(d.metal)) &&
            d.finish >= 0.5 && d.finish <= 1 &&
            (d.tone === undefined || (d.tone >= 0.5 && d.tone <= 1)) &&
            d.glow >= 0 && d.glow <= 3;
    }));

check("A5 the designs are frozen - a venue cannot be repainted at runtime",
    Object.isFrozen(RAIL_DESIGNS) &&
    VENUES.every((v) => Object.isFrozen(v.railDesign) &&
        Object.isFrozen(v.railDesign.colors)));

// ============================================================
section("B. more premium as the entry fee climbs");
// ============================================================

{
    const plain = VENUES.filter((v) => v.premium <= 3);
    const upper = VENUES.filter((v) => v.premium >= 8);
    const precious = ["burl", "carbon", "marble"];

    check("B1 the bottom three are timber with no metal and no light",
        plain.every((v) => v.railDesign.base === "grain" &&
            v.railDesign.metal === undefined && v.railDesign.glow === 0));

    check("B2 London, the first venue, is the plainest of all: no inlay",
        VENUES[0].id === "london" && VENUES[0].railDesign.motif === "none");

    check("B3 from Cairo (the eighth venue) up, every rail has real metal inlay",
        upper.every((v) => v.railDesign.metal !== undefined),
        upper.filter((v) => v.railDesign.metal === undefined).map((v) => v.id).join(","));

    check("B4 burl, carbon and marble only in the top third",
        VENUES.every((v) => !precious.includes(v.railDesign.base) || v.premium >= 11),
        VENUES.filter((v) => precious.includes(v.railDesign.base) && v.premium < 11)
            .map((v) => v.id).join(","));

    check("B5 the top venue, Manhattan, is marble and gold",
        VENUES[15].id === "manhattan" && VENUES[15].railDesign.base === "marble" &&
        VENUES[15].railDesign.metal !== undefined);

    const metalBand = (v) => ["brass", "silver"].includes(v.decor.edgeBand.material);

    check("B6 the band round the table's edge turns to metal exactly where " +
        "the metal inlay begins, and stays metal",
        VENUES.every((v) => metalBand(v) === (v.premium >= 8)),
        VENUES.map((v) => `${v.id}:${v.decor.edgeBand.material}`).join(" "));
}

// ============================================================
section("C. as legible as before");
// ============================================================

check("C1 atLuminance gives a colour of the asked luminance and the same hue",
    [[0xa32a22, 0.3], [0x1d4ea3, 0.2], [0x8a6f58, 0.35], [0x000000, 0.1]]
        .every(([hex, target]) => Math.abs(luminance(atLuminance(hex, target)) - target) < 0.006));

{
    const lums = VENUES.map((v) => luminance(baseColour(v.railDesign, v.wood.rail)));
    const wanted = VENUES.map((v) => luminance(v.wood.rail) *
        RAIL_SKIN.BASE_SHARE * (v.railDesign.tone ?? 1));

    check("C2 every base is drawn at its venue's rail luminance (times " +
        "the old grain's share, and its tone), whatever its hue",
        lums.every((l, i) => Math.abs(l - wanted[i]) < 0.006),
        lums.map((l, i) => `${VENUES[i].id}:${l.toFixed(3)}/${wanted[i].toFixed(3)}`)
            .filter((_, i) => Math.abs(lums[i] - wanted[i]) >= 0.006).join(" "));

    const untoned = VENUES.map((v) => luminance(v.wood.rail));

    check("C3 the ladder under the designs still darkens step by step " +
        "as the stake rises",
        untoned.every((l, i) => i === 0 || l < untoned[i - 1] + 1e-9),
        untoned.map((l) => l.toFixed(3)).join(" "));

    const apart = VENUES.map((v, i) => lums[i] - luminance(v.background));

    check("C4 and every rail - even the black lacquers, the carbon and " +
        "the marble - stands off its room by at least 0.12",
        apart.every((d) => d >= 0.12),
        VENUES.map((v, i) => `${v.id}:${apart[i].toFixed(3)}`)
            .filter((_, i) => apart[i] < 0.12).join(" "));
}

// ============================================================
section("D. the paint lands where it is painted");
// ============================================================

{
    const sides = railSides(layout);
    const P = 128;
    let frames = true;
    let edges = true;
    let inward = true;

    const random = seededRandom("frames");

    for (const side of sides) {

        const m = side.matrix(P);

        for (let k = 0; k < 20; k += 1) {

            const s = (random() * 2 - 1) * side.half;
            const t = random() * layout.band;
            const w = side.toWorld(s, t);
            const px = m[0] * s + m[2] * t + m[4];
            const py = m[1] * s + m[3] * t + m[5];

            if (Math.abs(px - (w.x + layout.frameX) * P) > 1e-6 ||
                Math.abs(py - (w.z + layout.frameZ) * P) > 1e-6) {
                frames = false;
            }

        }

        const outer = side.toWorld(0, 0);
        const deeper = side.toWorld(0, 0.1);

        if (Math.abs(Math.abs(outer.x) - layout.frameX) > 1e-9 &&
            Math.abs(Math.abs(outer.z) - layout.frameZ) > 1e-9) {
            edges = false;
        }

        if (Math.hypot(deeper.x, deeper.z) >= Math.hypot(outer.x, outer.z)) {
            inward = false;
        }

    }

    check("D1 each side's canvas transform puts (s, t) exactly where " +
        "toWorld says, on a canvas whose corner is the table's",
        frames);

    check("D2 t = 0 is the table's outer edge on all four sides, and " +
        "t grows toward the cloth",
        edges && inward);

    // The rail's top face has UV (x, -z); three samples
    // (uv * repeat + offset), with v counted up from the canvas's
    // last row (flipY).
    const place = skinTransform(layout);
    const H = 2 * layout.frameZ;
    const W = 2 * layout.frameX;
    const lands = [[-layout.frameX, -layout.frameZ], [layout.frameX, layout.frameZ],
        [1.2, -3.4], [-2.8, 4.1]].every(([x, z]) => {
        const u = x * place.repeat.x + place.offset.x;
        const v = -z * place.repeat.y + place.offset.y;
        const px = u * W;
        const py = (1 - v) * H;
        return Math.abs(px - (x + layout.frameX)) < 1e-9 &&
            Math.abs(py - (z + layout.frameZ)) < 1e-9;
    });

    check("D3 the texture placement lands every painted point on the " +
        "rail's top face where it was painted",
        lands);

    const inner = layout.fields.inner;
    let clear = true;
    const counts = [];

    for (const side of sides) {

        const runs = clearRuns(layout, side, inner[0], inner[1]);
        counts.push(runs.length);

        for (const [s0, s1] of runs) {
            for (let s = s0; s <= s1; s += 0.01) {
                for (const t of [inner[0], inner[1]]) {
                    const p = side.toWorld(s, t);
                    for (const rim of layout.rims) {
                        const dx = (p.x - rim.x) / rim.rx;
                        const dz = (p.z - rim.z) / rim.rz;
                        if (dx * dx + dz * dz <= 1) {
                            clear = false;
                        }
                    }
                }
            }
        }

    }

    check("D4 an inlay's runs never enter a pocket: one run on each " +
        "short rail, two on each long one (the side pocket splits it)",
        clear && counts.join(",") === "1,2,1,2",
        `clear=${clear} runs=${counts.join(",")}`);
}

// ============================================================
section("E. painting, on a recording canvas");
// ============================================================

/** Enough of CanvasRenderingContext2D to record what is drawn. */
function recordingCanvas(width, height) {

    const canvas = { width, height };
    const log = [];
    const stack = [];
    let m = [1, 0, 0, 1, 0, 0];
    let path = [];
    let out = 0;
    const state = {
        fillStyle: "#000", strokeStyle: "#000", lineWidth: 1,
        lineCap: "butt", lineJoin: "miter", shadowColor: "", shadowBlur: 0,
        globalAlpha: 1
    };

    const point = (x, y) => {
        const px = m[0] * x + m[2] * y + m[4];
        const py = m[1] * x + m[3] * y + m[5];
        path.push([px, py]);
    };

    const ctx = {
        canvas,
        save: () => stack.push({ m: m.slice(), state: { ...state } }),
        restore: () => {
            const top = stack.pop();
            if (top) {
                m = top.m;
                Object.assign(state, top.state);
            }
        },
        setTransform: (a, b, c, d, e, f) => { m = [a, b, c, d, e, f]; },
        beginPath: () => { path = []; },
        closePath: () => {},
        moveTo: point,
        lineTo: point,
        rect: (x, y, w, h) => { point(x, y); point(x + w, y + h); },
        arc: (x, y, r) => { point(x - r, y - r); point(x + r, y + r); },
        ellipse: (x, y, rx, ry) => {
            const r = Math.max(rx, ry);
            point(x - r, y - r); point(x + r, y + r);
        },
        clip: () => {},
        fillRect: (x, y, w, h) => {
            log.push(["fillRect", state.fillStyle]);
            point(x, y); point(x + w, y + h);
        },
        fill: () => {
            log.push(["fill", state.fillStyle, path.length]);
            for (const [px, py] of path) {
                // A painter may run past its clip by a little; a
                // point far outside the canvas is a wrong frame.
                if (px < -0.25 * width || px > 1.25 * width ||
                    py < -0.25 * height || py > 1.25 * height) {
                    out += 1;
                }
            }
        },
        stroke: () => log.push(["stroke", state.strokeStyle, path.length, state.lineWidth])
    };

    for (const key of Object.keys(state)) {
        Object.defineProperty(ctx, key, {
            get: () => state[key],
            set: (value) => { state[key] = value; }
        });
    }

    canvas.getContext = () => ctx;
    canvas.log = log;
    canvas.outside = () => out;

    return canvas;

}

{
    const results = new Map();

    for (const venue of VENUES) {
        results.set(venue.id, paintRailSkin(venue, layout, { createCanvas: recordingCanvas }));
    }

    const all = [...results.values()];
    const size = (c, P) => c.width === Math.ceil(2 * layout.frameX * P) &&
        c.height === Math.ceil(2 * layout.frameZ * P);

    check("E1 every venue paints three canvases, at the colour and layer " +
        "resolutions",
        all.every((r) => r && size(r.colour, RAIL_SKIN.PX_PER_UNIT) &&
            size(r.surface, RAIL_SKIN.LAYER_PX_PER_UNIT) &&
            size(r.glow, RAIL_SKIN.LAYER_PX_PER_UNIT)));

    // Points laid down on the colour layer: batched paths (carbon's
    // weave is two fills a side) still count every shape in them.
    const points = (r) => r.colour.log.reduce((n, e) =>
        n + (typeof e[2] === "number" ? e[2] : 0), 0);
    // The same venue with its inlay taken away: what is left is the
    // base alone, so the difference is the inlay.
    const bare = (v) => points(paintRailSkin(
        { ...v, railDesign: { ...v.railDesign, motif: "none" } },
        layout, { createCanvas: recordingCanvas }));

    check("E2 every venue draws its rail - thousands of points on the " +
        "colour layer - and every inlay adds to it",
        VENUES.every((v) => points(results.get(v.id)) > 2000) &&
        VENUES.every((v) => v.railDesign.motif === "none" ||
            points(results.get(v.id)) > bare(v)),
        VENUES.map((v) => `${v.id}:${points(results.get(v.id))}-${bare(v)}`).join(" "));

    const metalFills = (r) => r.surface.log.filter((e) =>
        /rgb\(255,\d+,255\)/.test(String(e[1]))).length;

    check("E3 inlaid metal is real metal: every venue with a metal colour " +
        "puts metalness on the surface layer, and no other does",
        VENUES.every((v) => (metalFills(results.get(v.id)) > 0) ===
            (v.railDesign.metal !== undefined)),
        VENUES.map((v) => `${v.id}:${metalFills(results.get(v.id))}`).join(" "));

    const lit = (r) => r.glow.log.filter((e) =>
        e[0] !== "fillRect" && String(e[1]) !== "rgb(0,0,0)").length;

    check("E4 only the neon and the embers give off light",
        VENUES.every((v) => (lit(results.get(v.id)) > 0) === (v.railDesign.glow > 0)),
        VENUES.filter((v) => (lit(results.get(v.id)) > 0) !== (v.railDesign.glow > 0))
            .map((v) => v.id).join(","));

    check("E5 nothing is drawn far off the canvas, on any layer",
        all.every((r) => r.colour.outside() === 0 &&
            r.surface.outside() === 0 && r.glow.outside() === 0),
        VENUES.map((v) => `${v.id}:${results.get(v.id).colour.outside()}`)
            .filter((x) => !x.endsWith(":0")).join(" "));

    const again = paintRailSkin(VENUES[5], layout, { createCanvas: recordingCanvas });
    const first = results.get(VENUES[5].id);

    check("E6 the same venue paints the same rail every time - seeded, " +
        "not random",
        JSON.stringify(again.colour.log) === JSON.stringify(first.colour.log) &&
        JSON.stringify(again.glow.log) === JSON.stringify(first.glow.log));

    check("E7 and no two venues paint the same rail",
        new Set(all.map((r) => JSON.stringify(r.colour.log))).size === 16);
}

// ============================================================
section("F. on the table");
// ============================================================

{
    const f = layout.fields;
    const order = [f.edge, f.insert, f.sights, f.groove, f.inner];

    check("F1 the layout's strips run in order from the edge to the " +
        "cushion and end exactly at the cushion's back",
        order.every((r, i) => r[0] < r[1] && (i === 0 || Math.abs(r[0] - order[i - 1][1]) < 1e-9)) &&
        f.edge[0] === 0 && Math.abs(f.inner[1] - layout.band) < 1e-9 &&
        Math.abs(layout.band - 0.42) < 1e-9,
        JSON.stringify(f));

    check("F2 the sights sit inside the sight strip",
        (() => {
            const sp = table._sightPositions();
            const fromEdge = layout.frameX - sp.railCentreX;
            return fromEdge > f.sights[0] && fromEdge < f.sights[1];
        })());

    const material = table.materials.railWood;
    const map = material.map;

    check("F3 headless there is no canvas, so no skin - and the rail " +
        "keeps the material it had",
        getRailSkin(VENUES[3], layout) === null &&
        table.applyRailSkin(VENUES[3]) === false &&
        material.map === map && table.prepareRailSkin(VENUES[3]) === false);

    const insert = table.group.children.filter((c) => c.name === "RailInsert");

    table.applyDecor(TABLE_ENVIRONMENTS.manhattan.decor);
    const gold = insert.every((m) => m.material === table.materials.brass);

    table.applyDecor(TABLE_ENVIRONMENTS.monaco.decor);
    const platinum = insert.every((m) => m.material === table.materials.silver);

    table.applyDecor(TABLE_ENVIRONMENTS.london.decor);
    const timber = insert.every((m) => m.material === table.materials.insertWood);

    check("F4 the outer band is brass at Manhattan, platinum at Monaco, " +
        "and timber again at London - applyDecor undoes itself",
        insert.length > 0 && gold && platinum && timber);
}

table.dispose();

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;
