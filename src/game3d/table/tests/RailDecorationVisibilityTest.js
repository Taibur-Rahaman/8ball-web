import crypto from "node:crypto";

import PoolTable, {
    TABLE,
    TABLE_VISUAL,
    FACING_MITRE,
    pocketPositions,
    cushionSegments,
    cushionFacings,
    pocketMouths
} from "../PoolTable.js";

import {
    findEnvironment,
    environmentIds
} from "../TableEnvironmentConfig.js";

import {
    buildGameplayCamera,
    decorationVisibility,
    validateAgainstLandmarks
} from "./support/gameplayProjection.js";

// ============================================================
// RAIL DECORATION VISIBILITY (CP324)
// ============================================================
//
// ---- THE GAP THIS CLOSES ----
//
// VenueDecorTest has 86 green assertions about the decoration
// system. Every one of them is about CONFIGURATION: that the
// ladder is data-driven, bounded, reversible, idempotent, and
// physically inert. Not one asks whether the player can see the
// decoration.
//
// They were all green while the entire ladder was invisible.
// _buildRails() extrudes the timber with bevelEnabled and
// ExtrudeGeometry adds bevelThickness at BOTH ends of the depth,
// so the rail spans -0.018 .. 0.338 rather than the 0 .. 0.32
// that method's own comment claims. Every decoration was authored
// as a small offset from TABLE.RAIL_HEIGHT - a surface 18 mm
// below the real one - and six of the seven were extruded inside
// solid timber.
//
// CP270 shipped that. CP317 then raised the inlay albedo, CP319
// raised the fill, CP321 and CP322 prepared metalness A/Bs. Four
// checkpoints tuning materials on meshes that did not render.
//
// ---- WHY THIS TEST IS NOT A SCREENSHOT ----
//
// It raycasts the real GameplayCamera. That answers "which mesh
// does this pixel show" exactly, needs no browser, and runs in a
// second. See support/gameplayProjection.js for why the
// reconstructed camera is trustworthy - section A re-runs that
// validation here rather than citing it.
//
// ---- WHAT IT CANNOT TELL YOU ----
//
// Geometric visibility only. A decoration that is front-most may
// still be invisible because it is black on black, or ugly, or
// floating. Those need a browser and a person. This test proves
// the necessary condition, which is the one that was silently
// false for five checkpoints.
//
// ---- HISTORY: SECTION D USED TO FAIL ON PocketOrnament ----
//
// CP324 left two assertions red. Both ornaments shared one origin
// offset while being drawn at two scales, so "flush with the rail
// top" could only be true for one of them. CP325 seats each
// ornament from its own top instead, deriving the clearance from
// the corner flourish so the mesh that already rendered did not
// move. The section is green now, and it is green because the
// geometry changed - not because the assertion did.

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.error(
            `  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
    }
}

const DECORATIONS = Object.freeze([
    "RailInsert", "RailAccent", "Diamond", "DiamondSocket",
    "Stud", "CornerOrnament", "PocketOrnament"
]);

const camera = buildGameplayCamera();

function meshesNamed(root, name) {

    const found = [];

    root.traverse((object) => {

        if (object.isMesh && object.name === name) {
            found.push(object);
        }

    });

    return found;

}

function tableFor(venueId) {

    const table = new PoolTable({ cueRack: false });

    if (venueId) {
        table.applyDecor(findEnvironment(venueId).decor);
    }

    table.group.updateMatrixWorld(true);

    return table;

}


// ============================================================
// A. THE CAMERA IS THE REAL ONE
// ============================================================
//
// Everything below is an inference from a reconstructed camera,
// so the reconstruction is checked first against the landmarks
// CP323 measured in the real D3D11 screenshot
// docs/cp319-after/cp309-c/venue-pool-hall.png. If this section
// fails, nothing after it means anything - a camera change has
// invalidated the method, not the geometry.

console.log("\nA. camera reconstruction vs the real render\n");

{
    const table = tableFor(null);

    const results = validateAgainstLandmarks(table.group, {
        table
    });

    check("all eight validation landmarks are present",
        results.length === 8, String(results.length));

    for (const result of results) {

        check(
            `landmark ${result.landmark.mesh} at y=` +
            `${result.landmark.y} is reproduced`,
            result.ok,
            `found ${result.found}, delta ${result.delta}`
        );

    }

    table.dispose();
}


// ============================================================
// B. THE RAIL SURFACE DATUM
// ============================================================
//
// The bug was a wrong datum, so the datum is asserted directly.
// RAIL_SURFACE_Y must be what the rail mesh actually reaches,
// and it must be derived from the same bevel the extrusion uses
// - a second hand-written 0.018 anywhere is the bug waiting to
// come back.

console.log("\nB. the visible rail surface\n");

{
    const table = tableFor(null);

    check("TABLE.RAIL_HEIGHT is unchanged at 0.32",
        TABLE.RAIL_HEIGHT === 0.32, String(TABLE.RAIL_HEIGHT));

    check("TABLE_VISUAL.RAIL_BEVEL exists and is positive",
        Number.isFinite(TABLE_VISUAL.RAIL_BEVEL) &&
        TABLE_VISUAL.RAIL_BEVEL > 0,
        String(TABLE_VISUAL.RAIL_BEVEL));

    check("RAIL_SURFACE_Y = RAIL_HEIGHT + RAIL_BEVEL",
        Math.abs(
            TABLE_VISUAL.RAIL_SURFACE_Y -
            (TABLE.RAIL_HEIGHT + TABLE_VISUAL.RAIL_BEVEL)
        ) < 1e-12,
        String(TABLE_VISUAL.RAIL_SURFACE_Y));

    check("the visible surface is ABOVE RAIL_HEIGHT",
        TABLE_VISUAL.RAIL_SURFACE_Y > TABLE.RAIL_HEIGHT);

    // The measurement that would have caught this in CP270.
    const rail = meshesNamed(table.group, "Rail")[0];

    let railTop = -Infinity;
    let railBottom = Infinity;

    const position = rail.geometry.attributes.position;

    for (let i = 0; i < position.count; i += 1) {
        railTop = Math.max(railTop, position.getY(i));
        railBottom = Math.min(railBottom, position.getY(i));
    }

    check("the Rail mesh really reaches RAIL_SURFACE_Y",
        Math.abs(railTop - TABLE_VISUAL.RAIL_SURFACE_Y) < 1e-6,
        `mesh top ${railTop.toFixed(6)}, datum ` +
        `${TABLE_VISUAL.RAIL_SURFACE_Y.toFixed(6)}`);

    check("and it drops RAIL_BEVEL below the cloth, symmetrically",
        Math.abs(railBottom + TABLE_VISUAL.RAIL_BEVEL) < 1e-6,
        railBottom.toFixed(6));

    // ---- CP325: THE ORNAMENT SEAT IS SCALE-INVARIANT ----
    //
    // The whole point of seating from the top is that the result
    // no longer depends on the scale. Asserting the two tops are
    // EQUAL - rather than merely both above the surface - is what
    // stops a future scale change re-burying one of them, which is
    // exactly how CP324 inherited this failure.
    const ornamentTop = (name) => {

        let top = -Infinity;

        for (const mesh of meshesNamed(table.group, name)) {

            const position = mesh.geometry.attributes.position;

            let local = -Infinity;

            for (let i = 0; i < position.count; i += 1) {
                local = Math.max(local, position.getY(i));
            }

            top = Math.max(
                top, mesh.position.y + local * mesh.scale.x);

        }

        return top;
    };

    const corner = ornamentTop("CornerOrnament");
    const pocket = ornamentTop("PocketOrnament");

    check("both ornament scales put their TOP at the same height",
        Math.abs(corner - pocket) < 1e-9,
        `corner ${corner.toFixed(6)}, pocket ${pocket.toFixed(6)}`);

    check("and that height is proud of the visible rail surface",
        corner > TABLE_VISUAL.RAIL_SURFACE_Y,
        `${corner.toFixed(6)} vs ` +
        `${TABLE_VISUAL.RAIL_SURFACE_Y.toFixed(6)}`);

    // CP325 moved only the mesh that was invisible. The corner
    // flourish's authored origin is pinned so that stays true.
    const cornerOrigin =
        meshesNamed(table.group, "CornerOrnament")[0].position.y;

    check("CornerOrnament's authored origin is untouched",
        Math.abs(
            cornerOrigin -
            (TABLE_VISUAL.RAIL_SURFACE_Y - 0.010)
        ) < 1e-12,
        cornerOrigin.toFixed(6));

    table.dispose();
}


// ============================================================
// C. NOTHING HERE MAY MOVE A COLLIDER
// ============================================================
//
// This is a VISUAL change to a file that also exports every
// collider input, so the exports are pinned by the same digest
// the checkpoint process uses. Recomputed here with the same
// payload shape as scripts/physics-digest.mjs, so a decoration
// edit that reached a collider number fails in the suite rather
// than in a manual step someone might skip.

console.log("\nC. collider inputs are untouched\n");

// Moved 2026-12-07 (af922cda -> cb5d269c) by a deliberate PHYSICS
// change, not a decoration: the side pockets were brought to
// regulation - narrower mouth, jaws cut at SIDE_FACING_MITRE. See
// the rebaseline note in PhysicsBoundaryTest, which pins the same
// value.
const COLLIDER_DIGEST =
    "cb5d269c2c7beba6596d0f95e69961d44a5c6cefc7dbae0af316a1c8c" +
    "4674f3c";

{
    const round = (value) => typeof value === "number"
        ? Number(value.toFixed(12))
        : value;

    const deep = (value) =>
        JSON.parse(JSON.stringify(value, (key, v) => round(v)));

    const payload = {
        TABLE: deep(TABLE),
        FACING_MITRE: round(FACING_MITRE),
        POCKET_MOUTH: round(TABLE_VISUAL.POCKET_MOUTH),
        SIDE_POCKET_EXTRA:
            round(TABLE_VISUAL.SIDE_POCKET_EXTRA),
        POCKET_MOUTH_RADIUS:
            round(TABLE_VISUAL.POCKET_MOUTH_RADIUS),
        pocketPositions: deep(pocketPositions()),
        cushionSegments: deep(cushionSegments()),
        cushionFacings: deep(cushionFacings()),
        pocketMouths: deep(pocketMouths())
    };

    const digest = crypto.createHash("sha256")
        .update(JSON.stringify(payload, null, 1))
        .digest("hex");

    check("the COLLIDER digest is byte-identical",
        digest === COLLIDER_DIGEST, digest);

    // RAIL_BEVEL is visual. If it ever reaches the collider
    // payload the digest above catches it, but naming the
    // intent makes the failure legible.
    check("RAIL_BEVEL is not a collider input",
        !JSON.stringify(payload).includes("RAIL_BEVEL"));
}


// ============================================================
// D. EVERY DECORATION THE VENUE ENABLES IS VISIBLE
// ============================================================
//
// The contract. For each venue, for each decoration applyDecor
// makes visible, at least one pixel the decoration occupies must
// show that decoration and not something in front of it.
//
// One assertion per venue per enabled decoration, so a failure
// names the venue and the mesh rather than reporting a count.
//
// ---- THE FORMER FAILURE: PocketOrnament (CP324 -> CP325) ----
//
// PocketOrnament failed at elite and high-roller after CP324's
// datum correction, and CP324 reported it rather than silencing
// it. The cause was a second, independent burial: both ornaments
// shared the authored height RAIL_SURFACE_Y - 0.010, commented
// "flush with the rail top", while being drawn at two different
// scales. An ornament reaches ORNAMENT_THICKNESS +
// ORNAMENT_BEVEL = 0.028 above its origin before scaling, so
//
//   corner  0.028 * 0.52 = 0.01456  ->  top 4.6 mm proud
//   pocket  0.028 * 0.30 = 0.00840  ->  top 1.6 mm under
//
// One origin offset cannot mean "flush" at two scales.
//
// CP325 seats each ornament from its own top, with the clearance
// derived from the corner flourish, so CornerOrnament's origin is
// unchanged to the bit and only the invisible mesh moved. Both
// tops now land at 0.342560.
//
// If this assertion ever goes red again, the fix is NOT a bespoke
// offset and NOT an exclusion: check _buildOrnaments()'s seatY()
// and the scales it is called with.

console.log("\nD. decoration visibility, per venue\n");

const censusRows = [];

for (const venueId of environmentIds()) {

    const table = tableFor(venueId);

    for (const name of DECORATIONS) {

        const instances = meshesNamed(table.group, name);

        const enabled = instances.some((m) => m.visible);

        if (!enabled) {

            // Not a silent skip: an intentionally hidden
            // decoration is a real state and is recorded, so the
            // census below can be read as a whole.
            censusRows.push({
                venueId, name, enabled: false, frontMost: 0
            });

            continue;

        }

        const result = decorationVisibility(table.group, name, {
            camera,
            stride: 3
        });

        censusRows.push({
            venueId,
            name,
            enabled: true,
            onScreen: result.onScreen,
            frontMost: result.frontMost,
            occluders: [...result.occluders]
                .sort((a, b) => b[1] - a[1])
                .map(([k, v]) => `${k}:${v}`)
                .join(", ")
        });

        check(
            `${venueId} / ${name} is visible to the player`,
            result.frontMost >= 1,
            `${result.onScreen} pixels occupied, 0 front-most; ` +
            `occluded by ${censusRows[censusRows.length - 1]
                .occluders}`
        );

    }

    table.dispose();

}


// ============================================================
// E. THE CONTRACT IS NOT VACUOUS
// ============================================================
//
// A visibility test that passes on a table with no decoration is
// worthless. These two assertions prove the method can say NO:
// pushing a decoration back under the timber must fail it.

console.log("\nE. the contract can fail\n");

{
    // The top venue, with every decoration on (it was
    // "high-roller" until the sixteen city venues, 2026-12-07).
    const table = tableFor("manhattan");

    const before = decorationVisibility(table.group, "RailInsert",
        { camera, stride: 3 });

    check("RailInsert is front-most as shipped",
        before.frontMost >= 1, String(before.frontMost));

    // Bury it again by exactly the bevel the fix accounts for.
    for (const mesh of meshesNamed(table.group, "RailInsert")) {
        mesh.position.y -= TABLE_VISUAL.RAIL_BEVEL;
    }

    table.group.updateMatrixWorld(true);

    const after = decorationVisibility(table.group, "RailInsert",
        { camera, stride: 3 });

    check("and lowering it by RAIL_BEVEL hides it completely",
        after.frontMost === 0,
        `${after.frontMost} front-most pixels remain`);

    check("the thing hiding it is the Rail",
        after.occluders.has("Rail"),
        [...after.occluders.keys()].join(", "));

    table.dispose();
}


// ============================================================
// CENSUS
// ============================================================

console.log("\n  venue / decoration census " +
    "(front-most pixels at 390x844)\n");

console.log(
    "    venue         decoration        enabled  frontMost");

for (const row of censusRows) {

    console.log(
        `    ${row.venueId.padEnd(13)} ${row.name.padEnd(17)} ` +
        `${(row.enabled ? "yes" : "no").padEnd(8)} ` +
        `${row.enabled ? String(row.frontMost) : "-"}`
    );

}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
