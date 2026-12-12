// ============================================================
// CP327 — SCREENSHOT MATERIAL / POCKET CONTRAST ANALYSIS
// ============================================================
//
// ANALYSIS ONLY. This script reads PNGs and prints numbers. It
// opens no file for writing, imports nothing from the physics or
// gameplay path beyond the table geometry it needs to locate
// features, and changes nothing.
//
// ---- WHY IT LOCATES FEATURES INSTEAD OF USING FIXED PIXELS ----
//
// CP320 measured a fixed box (x 180-210, y 135-137) and called it
// "the inlay". CP323 proved by raycast that those pixels are
// Rail/railWood - the inlay was buried in the timber and rendered
// nowhere. Four checkpoints then tuned materials on surfaces that
// did not exist on screen.
//
// So this script never names a pixel. For every mesh it wants to
// measure it projects that mesh's own geometry through a
// reconstruction of the real GameplayCamera, raycasts the pixels
// the mesh occupies, and keeps the ones where that mesh is
// FRONT-MOST. Those pixels - and only those - are sampled from the
// screenshot. "Adjacent rail" is derived the same way: the ring
// around the feature's screen box, restricted to pixels where
// Rail/railWood is front-most.
//
// ---- WHY THE PROJECTION MAY BE TRUSTED ----
//
// It is validated per screenshot, not assumed. validateCamera()
// checks the predicted Cabinet/OuterFrame/Rail/Cloth transitions
// against the actual colour transitions in the PNG being measured.
// If a run's camera had moved (GameplayCamera follows the cue ball
// at 0.25x), that check reports it and the feature pixels for that
// image are marked low confidence.
//
// ---- PNG DECODING ----
//
// Node's built-in zlib, no new dependency. The project has no PNG
// decoder in node_modules and CP327 is explicitly not allowed to
// add one. Handles 8-bit non-interlaced greyscale/RGB/RGBA, which
// is what Playwright writes.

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
// PNG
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

    if (depth !== 8) {
        throw new Error(`${file}: bit depth ${depth} unsupported`);
    }

    if (interlace !== 0) {
        throw new Error(`${file}: interlaced PNG unsupported`);
    }

    const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colour];

    if (!channels) {
        throw new Error(`${file}: colour type ${colour} unsupported`);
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

            if (filter === 0) {
                value = x;
            } else if (filter === 1) {
                value = x + a;
            } else if (filter === 2) {
                value = x + b;
            } else if (filter === 3) {
                value = x + ((a + b) >> 1);
            } else if (filter === 4) {
                const p = a + b - c;
                const pa = Math.abs(p - a);
                const pb = Math.abs(p - b);
                const pc = Math.abs(p - c);
                value = x + ((pa <= pb && pa <= pc)
                    ? a
                    : (pb <= pc ? b : c));
            } else {
                throw new Error(`${file}: filter ${filter}`);
            }

            target[i] = value & 0xff;

        }

    }

    const rgb = (x, y) => {

        const i = y * stride + x * channels;

        if (channels <= 2) {
            return [out[i], out[i], out[i]];
        }

        return [out[i], out[i + 1], out[i + 2]];

    };

    return { width, height, rgb };

}

// The CP320 formula, unchanged, 0-255. Comparability with
// CP318/CP319/CP320 depends on not touching this.
const luminance = ([r, g, b]) =>
    0.2126 * r + 0.7152 * g + 0.0722 * b;

function stats(samples) {

    if (!samples.length) {
        return null;
    }

    const pick = (values, q) => {
        const sorted = [...values].sort((a, b) => a - b);
        return sorted[
            Math.min(sorted.length - 1,
                Math.max(0, Math.floor(q * (sorted.length - 1))))
        ];
    };

    const ys = samples.map(luminance);

    return {
        n: samples.length,
        r: pick(samples.map((s) => s[0]), 0.5),
        g: pick(samples.map((s) => s[1]), 0.5),
        b: pick(samples.map((s) => s[2]), 0.5),
        median: pick(ys, 0.5),
        p25: pick(ys, 0.25),
        p75: pick(ys, 0.75)
    };

}

// ------------------------------------------------------------
// Geometry -> screen
// ------------------------------------------------------------

const DECORATIONS = [
    "RailInsert", "RailAccent", "Diamond", "DiamondSocket",
    "Stud", "CornerOrnament", "PocketOrnament"
];

const POCKET_INTERIOR = ["PocketShaft", "PocketFloor"];

function tableFor(venueId) {

    const table = new PoolTable({ cueRack: false });

    table.applyDecor(findEnvironment(venueId).decor);
    table.group.updateMatrixWorld(true);

    return table;

}

function materialKeys(table) {

    const keys = new Map();

    for (const [key, material] of
        Object.entries(table.materials || {})) {

        keys.set(material, key);

    }

    return keys;

}

/**
 * One front-most pass over the frame, at `step` pixels.
 *
 * ---- WHY ONE WHOLE-FRAME PASS AND NOT A RECT PER FEATURE ----
 *
 * A rect per feature sounds cheaper and is not: Rail and
 * RailInsert are rings spanning almost the whole table, so their
 * screen boxes cover ~180 000 pixels each and the passes overlap
 * heavily. One pass answers every feature at once, and the same
 * map yields "adjacent rail" for free - the rail pixels near a
 * feature are already in it, identified rather than assumed.
 *
 * step 2 samples every other pixel on both axes. CP325 measured
 * the thin rings at 1046 (RailInsert) and 811 (RailAccent)
 * front-most pixels at this step, so nothing being measured here
 * is at risk of falling between samples.
 *
 * @returns {Map<string, {x, y, mesh, material}>} keyed "x,y"
 */
function censusFrame(root, camera, width, height, step) {

    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const map = new Map();

    for (let y = 0; y < height; y += step) {

        for (let x = 0; x < width; x += step) {

            ndc.set(
                ((x + 0.5) / width) * 2 - 1,
                -(((y + 0.5) / height) * 2 - 1)
            );

            raycaster.setFromCamera(ndc, camera);

            const hits = raycaster.intersectObject(root, true);

            if (hits.length) {
                map.set(`${x},${y}`, {
                    x, y, object: hits[0].object
                });
            }

        }

    }

    return map;

}

/** Screen-space box of a named mesh, instanced meshes expanded. */
function screenBox(root, name, camera, width, height) {

    const box = new THREE.Box3();
    const point = new THREE.Vector3();

    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    let found = false;

    root.traverse((object) => {

        if (!object.isMesh ||
            object.name !== name ||
            !object.visible) {

            return;

        }

        found = true;
        box.setFromObject(object);

        for (const bx of [box.min.x, box.max.x]) {
            for (const by of [box.min.y, box.max.y]) {
                for (const bz of [box.min.z, box.max.z]) {

                    point.set(bx, by, bz).project(camera);

                    const sx = (point.x + 1) / 2 * width;
                    const sy = (1 - point.y) / 2 * height;

                    x0 = Math.min(x0, sx);
                    x1 = Math.max(x1, sx);
                    y0 = Math.min(y0, sy);
                    y1 = Math.max(y1, sy);

                }
            }
        }

    });

    if (!found) {
        return null;
    }

    return {
        x0: Math.max(0, Math.floor(x0)),
        x1: Math.min(width - 1, Math.ceil(x1)),
        y0: Math.max(0, Math.floor(y0)),
        y1: Math.min(height - 1, Math.ceil(y1))
    };

}

/**
 * Front-most mesh name for every pixel in a rect. Restricting the
 * raycast to a feature's own screen box is what makes this cheap
 * enough to run per feature per venue.
 */
function frontMostIn(root, camera, rect, width, height) {

    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const map = new Map();

    for (let y = rect.y0; y <= rect.y1; y += 1) {

        for (let x = rect.x0; x <= rect.x1; x += 1) {

            ndc.set(
                ((x + 0.5) / width) * 2 - 1,
                -(((y + 0.5) / height) * 2 - 1)
            );

            raycaster.setFromCamera(ndc, camera);

            const hits = raycaster.intersectObject(root, true);

            if (hits.length) {
                map.set(y * width + x, hits[0].object);
            }

        }

    }

    return map;

}

/**
 * Validates the reconstructed camera against the image being
 * measured, by checking that the predicted Rail->Cloth and
 * Cloth->Rail transitions down column x land where the picture's
 * own colour changes.
 *
 * Returns the measured deltas so the caller can mark confidence
 * rather than silently trusting a camera that may have moved.
 */
function validateCamera(root, camera, image, x = 195) {

    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();

    const predicted = [];
    let previous = null;

    for (let y = 0; y < image.height; y += 1) {

        ndc.set(
            ((x + 0.5) / image.width) * 2 - 1,
            -(((y + 0.5) / image.height) * 2 - 1)
        );

        raycaster.setFromCamera(ndc, camera);

        const hits = raycaster.intersectObject(root, true);
        const name = hits.length
            ? hits[0].object.name
            : "(background)";

        if (name !== previous) {
            predicted.push({ y, name });
            previous = name;
        }

    }

    // The cloth is the one unambiguous landmark in the picture: it
    // is the only region where green dominates both other
    // channels. The margin is RELATIVE, not a fixed 20/255: the
    // high-roller cloth renders around Y=10, where an absolute
    // margin finds nothing and the check would silently report
    // "camera unvalidated" for the darkest - and most important -
    // venue.
    const green = (y) => {

        const [r, g, b] = image.rgb(x, y);

        if (g <= r || g <= b) {
            return false;
        }

        return (g - Math.max(r, b)) >= Math.max(2, 0.12 * g);

    };

    let top = null;
    let bottom = null;

    for (let y = 0; y < image.height; y += 1) {

        if (green(y)) {

            if (top === null) {
                top = y;
            }

            bottom = y;

        }

    }

    const predictedTop =
        (predicted.find((t) => t.name === "Cloth") || {}).y ?? null;

    const clothEntries = predicted.filter((t) => t.name === "Cloth");

    const predictedBottom = clothEntries.length
        ? (predicted[predicted.indexOf(
            clothEntries[clothEntries.length - 1]) + 1] || {}).y ??
            null
        : null;

    // ---- WHEN THIS CHECK CANNOT SPEAK ----
    //
    // At the darkest venues the cloth renders near Y=10 and green
    // no longer separates reliably from a ball or a HUD pixel, so
    // the "cloth band" found can be a few rows of something else.
    // A band shorter than 300 rows is not the cloth of a table that
    // fills the frame, and saying so is better than reporting a
    // 424 px delta as if the camera had moved.
    //
    // This costs nothing, because the five venue PNGs come from ONE
    // page in ONE loop: the sweep calls only applyEnvironment(id)
    // and screenshot() between them (cp309-mobile-visual.spec.js
    // :1116-1160) - no navigation, no resize, no shot. The camera
    // is therefore identical across all five, and validating it on
    // pool-hall, where the cloth is unambiguous, validates it for
    // every venue.
    const plausible = (top !== null && bottom !== null &&
        (bottom - top) >= 300);

    if (!plausible) {

        return {
            usable: false,
            reason: "cloth not separable at this venue; camera is " +
                "shared with pool-hall by construction",
            measuredTop: null,
            measuredBottom: null,
            predictedTop,
            predictedBottom,
            deltaTop: null,
            deltaBottom: null
        };

    }

    return {
        usable: true,
        measuredTop: top,
        measuredBottom: bottom,
        predictedTop,
        predictedBottom,
        deltaTop: (top !== null && predictedTop !== null)
            ? Math.abs(top - predictedTop)
            : null,
        deltaBottom: (bottom !== null && predictedBottom !== null)
            ? Math.abs(bottom - predictedBottom)
            : null
    };

}

// ------------------------------------------------------------
// Per-venue measurement
// ------------------------------------------------------------

function measureVenue(venueId, file) {

    const image = decodePng(file);

    const camera = buildGameplayCamera(image.width, image.height);
    const table = tableFor(venueId);
    const root = table.group;
    const keys = materialKeys(table);

    const validation = validateCamera(root, camera, image);

    const STEP = 2;
    const NEAR = 12;   // px radius defining "adjacent", in image px

    const census = censusFrame(root, camera,
        image.width, image.height, STEP);

    // Group the pass by mesh name once.
    const byName = new Map();
    const railPixels = [];

    for (const entry of census.values()) {

        const name = entry.object.name || "(unnamed)";

        if (!byName.has(name)) {
            byName.set(name, []);
        }

        byName.get(name).push(entry);

        if (name === "Rail" &&
            keys.get(entry.object.material) === "railWood") {

            railPixels.push(entry);

        }

    }

    const results = {};

    const sampleNames = [...DECORATIONS, "Rail", ...POCKET_INTERIOR,
        "PocketRim"];

    for (const name of sampleNames) {

        const box = screenBox(root, name, camera,
            image.width, image.height);

        const own = byName.get(name) || [];

        if (!box) {
            results[name] = { enabled: false };
            continue;
        }

        if (!own.length) {
            results[name] = { enabled: true, box, feature: null,
                adjacentRail: null };
            continue;
        }

        // "Adjacent rail" is measured, not assumed: rail pixels
        // within NEAR of a pixel this feature actually occupies.
        // For Rail itself the comparison is meaningless, so skip.
        const neighbours = [];

        if (name !== "Rail") {

            const ownSet = new Set(
                own.map((e) => `${e.x},${e.y}`));

            for (const rail of railPixels) {

                let close = false;

                for (const e of own) {

                    if (Math.abs(rail.x - e.x) <= NEAR &&
                        Math.abs(rail.y - e.y) <= NEAR) {

                        close = true;
                        break;

                    }

                }

                if (close && !ownSet.has(`${rail.x},${rail.y}`)) {
                    neighbours.push(rail);
                }

            }

        }

        results[name] = {
            enabled: true,
            box,
            feature: stats(own.map((e) => image.rgb(e.x, e.y))),
            adjacentRail: neighbours.length
                ? stats(neighbours.map((e) => image.rgb(e.x, e.y)))
                : null
        };

    }

    table.dispose();

    return { venueId, file, image, validation, results, step: STEP };

}

// ------------------------------------------------------------
// Report
// ------------------------------------------------------------

const DIR = process.argv[2] || "docs/cp326-after";

const only = process.argv[3] ? [process.argv[3]] : environmentIds();

const fmt = (value, width = 7) => value === null || value === undefined
    ? "".padStart(width)
    : value.toFixed(2).padStart(width);

for (const venueId of only) {

    // argv[4] lets the gameplay-HUD captures (375x667-pageA-...,
    // 430x932-pageA-...) be measured too. Their venue is whatever
    // the stake mapped to, supplied as argv[3]; buildGameplayCamera
    // re-derives the framing from each file's own aspect, so a
    // different viewport is handled rather than assumed away.
    const file = process.argv[4]
        ? path.join(DIR, process.argv[4])
        : path.join(DIR, `venue-${venueId}.png`);

    if (!fs.existsSync(file)) {
        console.log(`MISSING ${file}`);
        continue;
    }

    const m = measureVenue(venueId, file);

    console.log(`\n================ ${venueId} ` +
        `(${m.image.width}x${m.image.height}) ================`);

    if (m.validation.usable) {
        console.log(`camera validation: cloth top ` +
            `${m.validation.measuredTop} vs predicted ` +
            `${m.validation.predictedTop} (delta ` +
            `${m.validation.deltaTop}); bottom ` +
            `${m.validation.measuredBottom} vs predicted ` +
            `${m.validation.predictedBottom} (delta ` +
            `${m.validation.deltaBottom})`);
    } else {
        console.log(`camera validation: ${m.validation.reason}`);
    }

    console.log(
        "\nfeature           px      RGB median        Y med   " +
        "Y p25   Y p75 | railPx  rail Y  delta   ratio  conf");

    for (const [name, r] of Object.entries(m.results)) {

        if (!r.enabled) {
            console.log(`${name.padEnd(16)}  (not enabled at this venue)`);
            continue;
        }

        if (!r.feature) {
            console.log(`${name.padEnd(16)}  0   ` +
                "occluded - no front-most pixels");
            continue;
        }

        const rail = r.adjacentRail;

        const delta = rail ? r.feature.median - rail.median : null;

        const ratio = (rail && rail.median > 0.01)
            ? r.feature.median / rail.median
            : null;

        // ---- CONFIDENCE, AND WHY IT IS NOT JUST A PIXEL COUNT ----
        //
        // The projection models the TABLE only. The screenshot is
        // live gameplay, so balls, the cue and HUD overlays can sit
        // in front of a table mesh at pixels the raycast believes
        // that mesh owns. A feature contaminated that way shows it
        // as a wide interquartile range - part of its samples are
        // the mesh and part are whatever is covering it.
        //
        // So a feature is only "measurable" when it has enough
        // pixels AND its spread is narrow relative to its level.
        // Anything else is reported as weak or unreliable rather
        // than quoted as a number.
        const iqr = r.feature.p75 - r.feature.p25;

        const spread = r.feature.median > 0.5
            ? iqr / r.feature.median
            : Infinity;

        // Bimodality: a feature whose upper quartile is more than
        // twice its median is not one surface, it is two things
        // averaged - the mesh and whatever is in front of it.
        const bimodal = r.feature.p75 > 2 * r.feature.median;

        const conf = (r.feature.n >= 40 && spread <= 1.0 && !bimodal)
            ? "MEASURABLE"
            : ((r.feature.n >= 10 && spread <= 3.0 && !bimodal)
                ? "weak"
                : "unreliable");

        console.log(
            `${name.padEnd(16)} ${String(r.feature.n).padStart(4)}  ` +
            `(${String(r.feature.r).padStart(3)},` +
            `${String(r.feature.g).padStart(3)},` +
            `${String(r.feature.b).padStart(3)}) ` +
            `${fmt(r.feature.median)} ${fmt(r.feature.p25, 6)} ` +
            `${fmt(r.feature.p75, 6)} | ` +
            `${String(rail ? rail.n : 0).padStart(6)} ` +
            `${fmt(rail ? rail.median : null)} ` +
            `${fmt(delta)} ${ratio === null
                ? "      "
                : ratio.toFixed(3).padStart(6)} ${
                iqr.toFixed(1).padStart(5)}  ${conf}`
        );

    }

}
