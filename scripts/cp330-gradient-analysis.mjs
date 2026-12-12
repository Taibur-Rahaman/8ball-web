// ============================================================
// CP330 — WIDTH-MATCHED RAIL GRADIENT ANALYSIS
// ============================================================
//
// ANALYSIS ONLY. Reads PNGs, prints numbers, writes nothing.
//
// ---- THE QUESTION ----
//
// CP328 measured RailInsert as slightly DARKER than the rail at
// every venue (-0.43 to -3.20), while CP329 showed from source
// that the insert's albedo is 1.7-2.3x the rail's and should make
// it BRIGHTER. CP329's leading hypothesis for the contradiction
// was a sampling asymmetry rather than a material defect:
//
//   the insert is a 3-pixel band, sampling one narrow slice of the
//   rail's width, while "adjacent rail" averaged ~9800 pixels
//   spanning the whole 0.5-unit rail from its bright bevelled
//   outer edge to its shaded inner edge
//
// If the rail is a gradient, comparing a 3 px slice against a
// wide average is not a fair comparison and the negative sign is
// an artifact of the reference, not a property of the insert.
//
// This script tests that by comparing like with like: 3-pixel
// insert against 3-pixel rail bands at increasing offsets to
// either side.
//
// ---- WHAT IT DELIBERATELY DOES NOT DO ----
//
// It does not pick pixels by hand and it does not introduce a new
// coordinate system. Feature locations come from the same
// projected-mesh raycast CP327 and CP329 used, so the spatial
// relationship being measured is the one those checkpoints
// measured. A band pixel is counted only where the front-most
// mesh is genuinely Rail/railWood; anything else (cloth, frame,
// accent, a pocket) is rejected and the rejection is reported.
//
// ---- DUPLICATED PNG DECODER ----
//
// The decoder is copied from scripts/cp327-screenshot-analysis.mjs
// rather than imported, because that file executes its analysis at
// module scope and importing it would run CP327 as a side effect.
// CP330 is also restricted to creating exactly one script, so the
// shared helper that would otherwise be the right answer is not
// created here.

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

import * as THREE from "three";

import PoolTable from "../src/game3d/table/PoolTable.js";

import {
    findEnvironment,
    environmentIds
} from "../src/game3d/table/TableEnvironmentConfig.js";

import {
    buildGameplayCamera
} from "../src/game3d/table/tests/support/gameplayProjection.js";

// ------------------------------------------------------------
// PNG (copied from CP327 - see header)
// ------------------------------------------------------------

function decodePng(file) {

    const buffer = fs.readFileSync(file);

    if (buffer.readUInt32BE(0) !== 0x89504e47) {
        throw new Error(`${file}: not a PNG`);
    }

    let offset = 8;
    let width = 0;
    let height = 0;
    let depth = 0;
    let colour = 0;
    let interlace = 0;

    const idat = [];

    while (offset < buffer.length) {

        const length = buffer.readUInt32BE(offset);
        const type = buffer.toString("ascii", offset + 4, offset + 8);
        const data = buffer.subarray(offset + 8, offset + 8 + length);

        if (type === "IHDR") {
            width = data.readUInt32BE(0);
            height = data.readUInt32BE(4);
            depth = data[8];
            colour = data[9];
            interlace = data[12];
        } else if (type === "IDAT") {
            idat.push(data);
        } else if (type === "IEND") {
            break;
        }

        offset += length + 12;

    }

    if (depth !== 8 || interlace !== 0) {
        throw new Error(`${file}: unsupported PNG form`);
    }

    const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colour];

    if (!channels) {
        throw new Error(`${file}: colour type ${colour}`);
    }

    const raw = zlib.inflateSync(Buffer.concat(idat));
    const stride = width * channels;
    const out = Buffer.alloc(height * stride);

    let pos = 0;

    for (let y = 0; y < height; y += 1) {

        const filter = raw[pos];
        pos += 1;

        const line = raw.subarray(pos, pos + stride);
        pos += stride;

        const target = out.subarray(y * stride, (y + 1) * stride);
        const prior = y > 0
            ? out.subarray((y - 1) * stride, y * stride)
            : null;

        for (let i = 0; i < stride; i += 1) {

            const x = line[i];
            const a = i >= channels ? target[i - channels] : 0;
            const b = prior ? prior[i] : 0;
            const c = (prior && i >= channels)
                ? prior[i - channels]
                : 0;

            let value;

            if (filter === 0) { value = x; }
            else if (filter === 1) { value = x + a; }
            else if (filter === 2) { value = x + b; }
            else if (filter === 3) { value = x + ((a + b) >> 1); }
            else if (filter === 4) {
                const p = a + b - c;
                const pa = Math.abs(p - a);
                const pb = Math.abs(p - b);
                const pc = Math.abs(p - c);
                value = x + ((pa <= pb && pa <= pc)
                    ? a : (pb <= pc ? b : c));
            } else {
                throw new Error(`${file}: filter ${filter}`);
            }

            target[i] = value & 0xff;

        }

    }

    const rgb = (x, y) => {

        const i = y * stride + x * channels;

        return channels <= 2
            ? [out[i], out[i], out[i]]
            : [out[i], out[i + 1], out[i + 2]];

    };

    return { width, height, rgb };

}

// The CP320 formula, unchanged.
const luminance = ([r, g, b]) =>
    0.2126 * r + 0.7152 * g + 0.0722 * b;

function stats(samples) {

    if (!samples.length) {
        return null;
    }

    const ys = samples.map(luminance).sort((a, b) => a - b);

    const at = (q) => ys[Math.min(ys.length - 1,
        Math.max(0, Math.floor(q * (ys.length - 1))))];

    return {
        n: ys.length,
        median: at(0.5),
        p25: at(0.25),
        p75: at(0.75),
        iqr: at(0.75) - at(0.25)
    };

}

// ------------------------------------------------------------
// Projection
// ------------------------------------------------------------

// Rows across the table's long sides, where the insert runs
// roughly parallel to the screen's vertical axis and a horizontal
// band is genuinely perpendicular to it. The table ends are
// excluded on purpose: there the ring runs horizontally and a
// horizontal band would sample ALONG it rather than across it.
// Expressed as FRACTIONS of image height, not pixels, so the same
// band of the table is sampled when the viewport changes - the
// Step 7 cross-check compares 375x667 and 430x932 against 390x844
// and a fixed pixel range would sample a different part of the
// table in each.
const ROW_MIN_FRAC = 200 / 844;
const ROW_MAX_FRAC = 640 / 844;
const ROW_STEP = 2;

function frontMostRow(root, camera, y, width, height, keys) {

    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const row = new Array(width).fill(null);

    for (let x = 0; x < width; x += 1) {

        ndc.set(
            ((x + 0.5) / width) * 2 - 1,
            -(((y + 0.5) / height) * 2 - 1)
        );

        raycaster.setFromCamera(ndc, camera);

        const hits = raycaster.intersectObject(root, true);

        if (hits.length) {

            row[x] = {
                mesh: hits[0].object.name || "(unnamed)",
                material: keys.get(hits[0].object.material) || "?"
            };

        }

    }

    return row;

}

/** Contiguous runs of a named mesh within one row. */
function runsOf(row, name) {

    const runs = [];
    let start = -1;

    for (let x = 0; x < row.length; x += 1) {

        const isIt = row[x] && row[x].mesh === name;

        if (isIt && start < 0) {
            start = x;
        } else if (!isIt && start >= 0) {
            runs.push({ x0: start, x1: x - 1 });
            start = -1;
        }

    }

    if (start >= 0) {
        runs.push({ x0: start, x1: row.length - 1 });
    }

    return runs;

}

/**
 * One width-matched band of rail pixels beside a feature run.
 *
 * `dir` is +1 outboard (away from the table centre, toward the
 * table edge) and -1 inboard (toward the cloth). `offset` is how
 * many pixels past the feature edge the band starts.
 *
 * Only pixels whose front-most mesh is Rail/railWood are kept -
 * a band that has run off the rail onto cloth, frame or a pocket
 * contributes nothing and is counted as rejected instead.
 */
function band(row, image, y, run, dirOutboard, offset, bandWidth) {

    const centre = row.length / 2;

    // Outboard is away from the screen centre of the table.
    const sign = (run.x0 + run.x1) / 2 < centre
        ? -dirOutboard
        : dirOutboard;

    const edge = sign < 0 ? run.x0 : run.x1;

    const samples = [];
    let rejected = 0;

    for (let i = 0; i < bandWidth; i += 1) {

        const x = edge + sign * (offset + i);

        if (x < 0 || x >= row.length) {
            rejected += 1;
            continue;
        }

        const cell = row[x];

        if (!cell || cell.mesh !== "Rail" ||
            cell.material !== "railWood") {

            rejected += 1;
            continue;

        }

        samples.push(image.rgb(x, y));

    }

    return { samples, rejected };

}

// ------------------------------------------------------------
// Per-venue
// ------------------------------------------------------------

const OFFSETS = [3, 6, 9];

function analyse(venueId, file, featureName, featureWidth) {

    const image = decodePng(file);

    const camera = buildGameplayCamera(image.width, image.height);

    const table = new PoolTable({ cueRack: false });
    table.applyDecor(findEnvironment(venueId).decor);
    table.group.updateMatrixWorld(true);

    const keys = new Map();

    for (const [key, material] of
        Object.entries(table.materials || {})) {

        keys.set(material, key);

    }

    const feature = [];

    const bands = new Map();
    const rejects = new Map();

    for (const dir of [1, -1]) {
        for (const offset of OFFSETS) {
            bands.set(`${dir > 0 ? "+" : "-"}${offset}`, []);
            rejects.set(`${dir > 0 ? "+" : "-"}${offset}`, 0);
        }
    }

    let runsSeen = 0;
    let runsUsed = 0;

    const rowMin = Math.round(ROW_MIN_FRAC * image.height);
    const rowMax = Math.round(ROW_MAX_FRAC * image.height);

    for (let y = rowMin; y <= rowMax; y += ROW_STEP) {

        const row = frontMostRow(table.group, camera, y,
            image.width, image.height, keys);

        for (const run of runsOf(row, featureName)) {

            runsSeen += 1;

            const w = run.x1 - run.x0 + 1;

            // Only runs at the expected width are used. A run that
            // is wider or narrower is the ring seen at a corner or
            // an end, where a horizontal band is not perpendicular
            // to it, and including it would blur the very gradient
            // being looked for.
            if (w !== featureWidth) {
                continue;
            }

            runsUsed += 1;

            for (let x = run.x0; x <= run.x1; x += 1) {
                feature.push(image.rgb(x, y));
            }

            for (const dir of [1, -1]) {

                for (const offset of OFFSETS) {

                    const key =
                        `${dir > 0 ? "+" : "-"}${offset}`;

                    const b = band(row, image, y, run, dir,
                        offset, featureWidth);

                    bands.get(key).push(...b.samples);
                    rejects.set(key,
                        rejects.get(key) + b.rejected);

                }

            }

        }

    }

    table.dispose();

    const out = {
        venueId,
        featureName,
        featureWidth,
        runsSeen,
        runsUsed,
        feature: stats(feature),
        bands: new Map(),
        rejects
    };

    for (const [key, samples] of bands) {
        out.bands.set(key, stats(samples));
    }

    return out;

}

// ------------------------------------------------------------
// Report
// ------------------------------------------------------------

const DIR = process.argv[2] || "docs/cp328-clean";
const FEATURE = process.argv[3] || "RailInsert";
const WIDTH = Number(process.argv[4] || 3);
const VENUES = process.argv[5]
    ? [process.argv[5]]
    : environmentIds();

const f = (s, key) => {

    if (!s) {
        return "     -  ";
    }

    return s[key].toFixed(2).padStart(8);

};

console.log(`\n### ${FEATURE} (${WIDTH} px), bands ${WIDTH} px ` +
    `wide.  + = outboard (toward the table edge), ` +
    `- = inboard (toward the cloth)\n`);

console.log(
    "venue         runs   feature      -9      -6      -3" +
    "      +3      +6      +9   |  f-(-3)   f-(+3)  (-3)-(+3)");

const rows = [];

for (const venueId of VENUES) {

    const file = path.join(DIR, `venue-${venueId}.png`);

    if (!fs.existsSync(file)) {
        console.log(`MISSING ${file}`);
        continue;
    }

    const r = analyse(venueId, file, FEATURE, WIDTH);

    if (!r.feature) {
        console.log(`${venueId.padEnd(13)} ` +
            `not present / not measurable ` +
            `(runs seen ${r.runsSeen}, used ${r.runsUsed})`);
        continue;
    }

    const m = (k) => {
        const s = r.bands.get(k);
        return s ? s.median : null;
    };

    const dm3 = m("-3");
    const dp3 = m("+3");

    console.log(
        `${venueId.padEnd(13)} ${String(r.runsUsed).padStart(4)} ` +
        `${f(r.feature, "median")}` +
        `${f(r.bands.get("-9"), "median")}` +
        `${f(r.bands.get("-6"), "median")}` +
        `${f(r.bands.get("-3"), "median")}` +
        `${f(r.bands.get("+3"), "median")}` +
        `${f(r.bands.get("+6"), "median")}` +
        `${f(r.bands.get("+9"), "median")}  | ` +
        `${dm3 === null ? "    -   "
            : (r.feature.median - dm3).toFixed(2).padStart(8)} ` +
        `${dp3 === null ? "    -   "
            : (r.feature.median - dp3).toFixed(2).padStart(8)} ` +
        `${(dm3 === null || dp3 === null) ? "    -   "
            : (dm3 - dp3).toFixed(2).padStart(9)}`
    );

    rows.push(r);

}

console.log("\n--- spread / IQR / sample counts ---");
console.log(
    "venue         feature n/IQR      -3 n/IQR       +3 n/IQR" +
    "      profile spread (max-min of the six bands)");

for (const r of rows) {

    const medians = [...r.bands.values()]
        .filter(Boolean).map((s) => s.median);

    const spread = medians.length
        ? Math.max(...medians) - Math.min(...medians)
        : null;

    const cell = (k) => {
        const s = r.bands.get(k);
        return s
            ? `${String(s.n).padStart(5)}/${s.iqr.toFixed(1)
                .padStart(5)}`
            : "     -/    -";
    };

    console.log(
        `${r.venueId.padEnd(13)} ` +
        `${String(r.feature.n).padStart(5)}/` +
        `${r.feature.iqr.toFixed(1).padStart(5)}   ` +
        `${cell("-3")}   ${cell("+3")}      ` +
        `${spread === null ? "-" : spread.toFixed(2)}`
    );

}

console.log("\n--- band pixels rejected (band left the railWood " +
    "surface) ---");

for (const r of rows) {

    const parts = [...r.rejects].map(([k, v]) => `${k}:${v}`)
        .join("  ");

    console.log(`${r.venueId.padEnd(13)} ${parts}`);

}
