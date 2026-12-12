import * as THREE from "three";

import PoolTable, {
    TABLE,
    pocketPositions,
    cushionSegments,
    cushionFacings,
    pocketMouths,
    FACING_MITRE
} from "../PoolTable.js";

import {
    TABLE_ENVIRONMENTS,
    DECOR_LIMITS,
    LEGIBILITY,
    environmentIds,
    findEnvironment
} from "../TableEnvironmentConfig.js";

import { getTableMaterials } from "../TableMaterials.js";

// ============================================================
// VENUE DECORATION SYSTEM (CP270)
// ============================================================
//
// ---- WHAT THIS IS TESTING, AND WHAT IT CANNOT ----
//
// It tests that the venue decoration system is real, data-driven,
// bounded, reversible, cheap, and physically inert. Every one of
// those is measurable without a screen.
//
// It does NOT test that the table LOOKS good. Nothing headless can,
// and a suite that implied otherwise would be worse than no suite.
// Whether the rail reads as premium is a question for a browser and
// a pair of eyes, and this checkpoint reports that separately.
//
// ---- THE ONE PROPERTY THAT MATTERS MOST ----
//
// Section F. Pool3D.applyEnvironment() runs at the start of a PAID
// match, and its existing contract is that it writes onto geometry
// that already exists - it builds nothing and disposes nothing,
// because a geometry rebuild there is a frame hitch on a table
// somebody has money on. A venue system is the obvious way to
// break that rule, so the rule is asserted: switching venue five
// times changes not one mesh count.

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.error(`  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
    }
}

const finite = (v) => Number.isFinite(v);

console.log("\nVENUE DECORATION SYSTEM\n");

const IDS = environmentIds();
const MATERIALS = getTableMaterials();


// ============================================================
console.log("  -- A. every venue declares a valid decoration --");
// ============================================================

for (const id of IDS) {

    const env = findEnvironment(id);
    const d = env.decor;

    check(`A1-${id} has a decor block`,
        Boolean(d) && typeof d === "object");

    check(`A2-${id} style is one of the known styles`,
        DECOR_LIMITS.styles.includes(d.style),
        String(d && d.style));

    check(`A3-${id} every material NAME it asks for is on the `
        + "allowlist AND actually exists in TableMaterials - a "
        + "typo here would silently fall back to a default metal",
        [
            d.inlay.material,
            d.studs.material,
            d.ornaments.material,
            d.railAccent.material,
            d.pocket.rim
        ].every((name) =>
            DECOR_LIMITS.materials.includes(name) &&
            Boolean(MATERIALS[name])));

    check(`A4-${id} numeric fields are finite and in range - no `
        + "NaN, no Infinity, nothing negative",
        finite(d.inlay.density) &&
        d.inlay.density >= DECOR_LIMITS.minDensity &&
        d.inlay.density <= DECOR_LIMITS.maxDensity &&
        finite(d.ornaments.corners) &&
        Number.isInteger(d.ornaments.corners) &&
        d.ornaments.corners >= 0 &&
        d.ornaments.corners <= DECOR_LIMITS.maxCornerOrnaments &&
        finite(d.pocket.interiorLevel) &&
        d.pocket.interiorLevel >= DECOR_LIMITS.minInteriorLevel &&
        d.pocket.interiorLevel <= DECOR_LIMITS.maxInteriorLevel);

    check(`A5-${id} booleans are booleans, not truthy strings`,
        typeof d.inlay.visible === "boolean" &&
        typeof d.inlay.sockets === "boolean" &&
        typeof d.studs.visible === "boolean" &&
        typeof d.ornaments.sidePockets === "boolean" &&
        typeof d.railAccent.visible === "boolean");

    check(`A6-${id} the block is frozen, like the rest of the `
        + "venue - a venue nobody can mutate at runtime",
        Object.isFrozen(d) &&
        Object.isFrozen(d.inlay) &&
        Object.isFrozen(d.pocket));

}


// ============================================================
console.log("\n  -- B. the ladder actually progresses --");
// ============================================================
//
// "Venue 5 is more premium than venue 1" has to mean something
// measurable, or it is a comment. Measured as a monotonic score
// over the decoration itself.

{
    const ordered = IDS
        .map((id) => findEnvironment(id))
        .sort((a, b) => a.premium - b.premium);

    const score = (env) => {

        const d = env.decor;

        return (d.inlay.visible ? 1 : 0)
            + (d.inlay.sockets ? 1 : 0)
            + (d.studs.visible ? 1 : 0)
            + d.ornaments.corners
            + (d.ornaments.sidePockets ? 2 : 0)
            + (d.railAccent.visible ? 1 : 0);

    };

    const scores = ordered.map(score);
    const interiors = ordered.map((e) => e.decor.pocket.interiorLevel);
    const lamps = ordered.map((e) => e.lighting.lampIntensity);

    check("B1 decoration never decreases as premium rises",
        scores.every((v, i) => i === 0 || v >= scores[i - 1]),
        scores.join(" -> "));

    check("B2 and it STRICTLY increases end to end, so the top "
        + "table is visibly not the bottom one",
        scores[scores.length - 1] > scores[0],
        scores.join(" -> "));

    check("B3 pocket interiors get deeper, never shallower",
        interiors.every((v, i) => i === 0 || v >= interiors[i - 1]),
        interiors.join(" -> "));

    check("B4 lamp intensity rises with premium",
        lamps.every((v, i) => i === 0 || v >= lamps[i - 1]),
        lamps.join(" -> "));

    check("B5 the sixteen venues are sixteen DISTINCT decoration "
        + "configurations, not one config with sixteen names",
        new Set(ordered.map((e) =>
            JSON.stringify(e.decor))).size === ordered.length);
}


// ============================================================
console.log("\n  -- C. lighting stays inside the legibility "
    + "floor --");
// ============================================================
//
// CP270 raised every venue's lamp and aux to brighten the cloth.
// The bounds that exist to stop a table becoming unreadable are
// re-checked here against the NEW values, because a brightness
// pass is exactly when a ceiling gets forgotten.

for (const id of IDS) {

    const l = findEnvironment(id).lighting;

    check(`C1-${id} lamp is inside [${LEGIBILITY.minLampIntensity}, `
        + `${LEGIBILITY.maxLampIntensity}] after the CP270 raise`,
        l.lampIntensity >= LEGIBILITY.minLampIntensity &&
        l.lampIntensity <= LEGIBILITY.maxLampIntensity,
        String(l.lampIntensity));

    check(`C2-${id} hemisphere and aux stay above their floors`,
        l.hemisphereIntensity >= LEGIBILITY.minHemisphereIntensity &&
        l.auxIntensity >= LEGIBILITY.minAuxIntensity,
        `hemi=${l.hemisphereIntensity} aux=${l.auxIntensity}`);

    check(`C3-${id} exposure was NOT used as the brightness lever `
        + "- it stays at or below 1.0, so the cloth got brighter "
        + "without the whole scene being pushed",
        l.exposure <= 1.0,
        String(l.exposure));

}


// ============================================================
console.log("\n  -- D. the table applies it --");
// ============================================================

const table = new PoolTable({ cueRack: false });

const byName = (name) => table.group.children
    .filter((child) => child.name === name);

const visibleCount = (name) => byName(name)
    .filter((child) => child.visible).length;

{
    check("D1 the decorative meshes exist on the table before any "
        + "venue is applied - they are BUILT once, not per venue",
        byName("Diamond").length === 1 &&
        byName("DiamondSocket").length === 1 &&
        byName("Stud").length === 1 &&
        byName("CornerOrnament").length === 4 &&
        byName("RailAccent").length === 1);

    check("D2 the rail accent starts hidden, so a table with no "
        + "environment applied is the plainest table",
        byName("RailAccent")[0].visible === false);

    check("D3 the pocket throat has its OWN material, separate "
        + "from the rim - a hole whose wall matches its lip does "
        + "not read as a hole",
        Boolean(MATERIALS.pocketShaft) &&
        MATERIALS.pocketShaft !== MATERIALS.pocketLeather);

    const shaft = [];
    const rim = [];

    table.group.traverse((child) => {
        if (child.name === "PocketShaft") { shaft.push(child); }
        if (child.name === "PocketRim") { rim.push(child); }
    });

    check("D4 all six shafts use it and all six rims do not",
        shaft.length === 6 &&
        rim.length === 6 &&
        shaft.every((m) => m.material === MATERIALS.pocketShaft) &&
        rim.every((m) => m.material === MATERIALS.pocketLeather));

    // ---- venue 1: the restrained end ----
    table.applyDecor(findEnvironment("london").decor);

    const plain = {
        diamonds: visibleCount("Diamond"),
        sockets: visibleCount("DiamondSocket"),
        studs: visibleCount("Stud"),
        corners: visibleCount("CornerOrnament"),
        accent: visibleCount("RailAccent")
    };

    check("D5 venue 1 shows sights and nothing else",
        plain.diamonds === 1 &&
        plain.sockets === 0 &&
        plain.studs === 0 &&
        plain.corners === 0 &&
        plain.accent === 0,
        JSON.stringify(plain));

    // ---- venue 16, the top: everything on ----
    table.applyDecor(findEnvironment("manhattan").decor);

    const elite = {
        diamonds: visibleCount("Diamond"),
        sockets: visibleCount("DiamondSocket"),
        studs: visibleCount("Stud"),
        corners: visibleCount("CornerOrnament"),
        accent: visibleCount("RailAccent")
    };

    check("D6 the top venue shows sockets, studs, all four corner "
        + "flourishes and the accent line",
        elite.sockets === 1 &&
        elite.studs === 1 &&
        elite.corners === 4 &&
        elite.accent === 1,
        JSON.stringify(elite));

    check("D7 and it picks the venue's metal: the top table's "
        + "sights are brass, the bottom table's are not",
        byName("Diamond")[0].material === MATERIALS.brass);

    // ---- and back down again ----
    table.applyDecor(findEnvironment("london").decor);

    check("D8 REVERSIBLE: going back to venue 1 fully undoes "
        + "venue 16. A player can drop from the Manhattan table to "
        + "London on one Pool3D instance",
        visibleCount("DiamondSocket") === 0 &&
        visibleCount("Stud") === 0 &&
        visibleCount("CornerOrnament") === 0 &&
        visibleCount("RailAccent") === 0 &&
        byName("Diamond")[0].material === MATERIALS.sight);

    check("D9 IDEMPOTENT: applying the same venue twice changes "
        + "nothing further",
        (() => {
            const before = JSON.stringify({
                d: visibleCount("Diamond"),
                s: visibleCount("Stud"),
                c: visibleCount("CornerOrnament")
            });
            table.applyDecor(findEnvironment("london").decor);
            return JSON.stringify({
                d: visibleCount("Diamond"),
                s: visibleCount("Stud"),
                c: visibleCount("CornerOrnament")
            }) === before;
        })());

    check("D10 a missing or malformed config is ignored, not "
        + "thrown - a cosmetic lookup must never fail a paid match",
        table.applyDecor(null) === false &&
        table.applyDecor(undefined) === false &&
        table.applyDecor("elite") === false &&
        table.applyDecor(42) === false);

    check("D11 and a config with junk inside it still does not "
        + "throw or produce a NaN instance count",
        (() => {
            const ok = table.applyDecor({
                style: "nonsense",
                inlay: { visible: true, density: NaN, material: "nope" },
                ornaments: { corners: 99 },
                pocket: { interiorLevel: Infinity }
            });
            const mesh = byName("Diamond")[0];
            return ok === true &&
                Number.isInteger(mesh.count) &&
                mesh.count >= 0 &&
                visibleCount("CornerOrnament") === 4;
        })());
}


// ============================================================
console.log("\n  -- E. instance counts and transforms are sane --");
// ============================================================

{
    table.applyDecor(findEnvironment("manhattan").decor);

    const instanced = ["Diamond", "DiamondSocket", "Stud"]
        .map((name) => byName(name)[0]);

    check("E1 the repeated details are InstancedMesh, so 52 "
        + "objects cost three draw calls and not fifty-two",
        instanced.every((mesh) => mesh.isInstancedMesh === true));

    check("E2 counts are deterministic integers within the "
        + "authored capacity",
        instanced.every((mesh) =>
            Number.isInteger(mesh.count) &&
            mesh.count >= 0 &&
            mesh.count <= mesh.instanceMatrix.count));

    check("E3 density is a fraction of the AUTHORED count, so "
        + "repeated calls cannot ratchet it downward",
        (() => {
            const full = instanced.map((m) => m.count);
            for (let i = 0; i < 5; i += 1) {
                table.applyDecor(
                    findEnvironment("manhattan").decor);
            }
            return instanced.every((m, i) => m.count === full[i]);
        })());

    check("E4 no instance matrix contains NaN or Infinity",
        instanced.every((mesh) =>
            Array.from(mesh.instanceMatrix.array)
                .every((value) => Number.isFinite(value))));

    check("E5 no decorative mesh has a non-finite transform",
        ["Diamond", "DiamondSocket", "Stud", "CornerOrnament",
            "PocketOrnament", "RailAccent"]
            .flatMap((name) => byName(name))
            .every((mesh) =>
                finite(mesh.position.x) && finite(mesh.position.y) &&
                finite(mesh.position.z) &&
                finite(mesh.scale.x) && mesh.scale.x > 0 &&
                finite(mesh.rotation.y)));

    check("E6 every material a venue can select is a real THREE "
        + "material with a finite colour",
        DECOR_LIMITS.materials.every((name) => {
            const m = MATERIALS[name];
            return Boolean(m) && Boolean(m.color) &&
                finite(m.color.r) && finite(m.color.g) &&
                finite(m.color.b);
        }));
}


// ============================================================
console.log("\n  -- F. no rebuild, and no physics --");
// ============================================================
//
// The contract that makes this safe to run at the start of a paid
// match, and the contract that makes it safe at all.

{
    const meshCount = () => {
        let n = 0;
        table.group.traverse(() => { n += 1; });
        return n;
    };

    const geometries = () => {
        const set = new Set();
        table.group.traverse((child) => {
            if (child.geometry) { set.add(child.geometry.uuid); }
        });
        return set.size;
    };

    const before = { meshes: meshCount(), geometries: geometries() };

    for (const id of IDS) {
        table.applyDecor(findEnvironment(id).decor);
    }

    const after = { meshes: meshCount(), geometries: geometries() };

    check("F1 NO REBUILD: cycling every venue adds and removes "
        + "not one object - visibility, material and instance "
        + "count only",
        after.meshes === before.meshes,
        `${before.meshes} -> ${after.meshes}`);

    check("F2 and allocates no new geometry, so the draw-call "
        + "ceiling is fixed by construction: the premium table is "
        + "no heavier than the plain one",
        after.geometries === before.geometries,
        `${before.geometries} -> ${after.geometries}`);

    // ---- the physics contract, serialized ----
    const contract = () => JSON.stringify({
        TABLE,
        FACING_MITRE,
        pocketPositions: pocketPositions(),
        cushionSegments: cushionSegments(),
        cushionFacings: cushionFacings(),
        pocketMouths: pocketMouths()
    });

    const physicsBefore = contract();

    for (const id of [...IDS].reverse()) {
        table.applyDecor(findEnvironment(id).decor);
    }

    check("F3 the collider contract is byte-identical after every "
        + "venue has been applied - TABLE, pocket positions, "
        + "cushion segments, cushion facings, pocket mouths and "
        + "the mitre angle",
        contract() === physicsBefore);

    check("F4 and applyDecor does not so much as MENTION the "
        + "physics exports - checked against the source, not "
        + "inferred from the result",
        await (async () => {

            const { readFile } = await import("node:fs/promises");
            const { fileURLToPath } = await import("node:url");
            const path = await import("node:path");

            const here = path.dirname(fileURLToPath(import.meta.url));

            const source = await readFile(
                path.join(here, "..", "PoolTable.js"), "utf8");

            const body = source
                .split("applyDecor(decor) {")[1]
                ?.split("\n    // ------")[0] ?? "";

            return body.length > 200 &&
                !/pocketPositions|cushionSegments|cushionFacings/
                    .test(body) &&
                !/POCKET_MOUTH|SIDE_POCKET_EXTRA|FACING_MITRE/
                    .test(body) &&
                !/PLAY_WIDTH|PLAY_LENGTH|POCKET_RADIUS/.test(body);

        })());
}


// ============================================================
console.log("\n  -- G. the venue reaches the table for real --");
// ============================================================
//
// Sections A-F exercise applyDecor directly. This one checks the
// wiring: that Pool3D's existing applyEnvironment actually calls
// it, so the system is connected rather than merely present.

{
    const { readFile } = await import("node:fs/promises");
    const { fileURLToPath } = await import("node:url");
    const path = await import("node:path");

    const here = path.dirname(fileURLToPath(import.meta.url));

    const pool3d = await readFile(
        path.join(here, "..", "..", "core", "Pool3D.js"), "utf8");

    const block = pool3d
        .split("applyEnvironment(environmentId) {")[1]
        ?.split("return env;")[0] ?? "";

    check("G1 applyEnvironment() calls applyDecor with the "
        + "venue's own decor block",
        /this\.table\.applyDecor\(env\.decor\)/.test(block));

    check("G2 guarded on the method, so an older table or a test "
        + "double cannot turn a cosmetic step into a thrown error",
        /typeof this\.table\.applyDecor === "function"/.test(block));

    check("G3 it stays beside the other three environment steps "
        + "rather than becoming a second venue pipeline",
        /_applyEnvironmentMaterials/.test(block) &&
        /_applyEnvironmentLighting/.test(block) &&
        /_applyEnvironmentRoom/.test(block));

    check("G4 and there is still exactly ONE venue table: no "
        + "second environment map was introduced",
        Object.keys(TABLE_ENVIRONMENTS).length === 16 &&
        IDS.length === 16);
}

// ============================================================
console.log("\n  -- CP319: pocket interior material contract --");
// ============================================================
//
// CP319 mutation testing found this uncovered: making
// pocketVoid transparent with opacity 0.35 passed every suite
// in the repository. A see-through pocket floor is exactly the
// "transparent-looking pocket void" the checkpoint forbids, and
// nothing would have caught it.
{
    const mats = getTableMaterials();

    const interior = ["pocketVoid", "pocketShaft", "pocketLeather"];

    for (const key of interior) {

        const m = mats[key];

        check(`${key} exists`, Boolean(m));

        if (!m) { continue; }

        check(`${key} is opaque`,
            m.transparent !== true && (m.opacity === undefined ||
                m.opacity === 1),
            `transparent=${m.transparent} opacity=${m.opacity}`);

        // The throat must read as a hole. Anything approaching
        // mid-grey stops being a recess and starts being a disk.
        const c = m.color;
        const lum = c
            ? 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b
            : 1;

        check(`${key} is dark enough to read as a recess`,
            lum <= 0.10, lum.toFixed(3));

    }

    // The floor is the deepest surface and must be the darkest,
    // or the pocket lights up from the bottom.
    const lumOf = (k) => {
        const c = mats[k] && mats[k].color;
        return c ? 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b : 1;
    };

    check("the pocket floor is no lighter than the shaft",
        lumOf("pocketVoid") <= lumOf("pocketShaft"));

    check("and the shaft is no lighter than the lip",
        lumOf("pocketShaft") <= lumOf("pocketLeather"));
}

table.dispose();

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
