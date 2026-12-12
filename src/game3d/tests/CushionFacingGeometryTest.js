// ============================================================
// CUSHION FACING GEOMETRY
// ============================================================
//
// Cover for CP16a: the twelve mitred cushion ends are symmetric
// and land on a stated contact plane.
//
// ---- the bug ----
// _addFacing() displaced each facing along its rail's outward
// normal by
//
//     swing = Math.abs(Math.sin(mitre)) * length
//
// to cancel the swing of the far tip. The displacement it was
// cancelling is length * sin(mitre) - SIGNED. Taking the absolute
// value cancelled the error for one mitre sign and doubled it for
// the other, so at every pocket one facing reached the cushion
// nose plane and its partner sat 0.15556u further back, buried in
// the rail. Measured before the fix, per-vertex in the band a
// ball occupies:
//
//   six facings   min|x| = 2.3994   (on the nose plane)
//   six facings   min|x| = 2.5550   (buried, never reaching it)
//
// The sign was only the symptom. The cause was that the mitre was
// applied without deciding which way the nose edge should run, so
// half the facings angled AWAY from their pocket and the swing
// term was patching over that.
//
// A second error travelled with it: side-pocket facings were
// anchored at POCKET_MOUTH while the straight side cushions stop
// at POCKET_MOUTH * SIDE_POCKET_EXTRA, leaving a 0.05005u gap
// between the rubber and its own facing.
//
// ---- the fix ----
// cushionFacings() states the nose edge of every facing: it
// starts where the straight cushion stops - taken from
// cushionSegments(), so the two cannot disagree - and runs
// FACING_MITRE off the rail, half toward the mouth and half back
// into the rail. Nothing is displaced afterwards.
//
// ---- why this matters beyond appearance ----
// The CP16 audit found a real physics defect: a square jaw edge
// deflects a rail-hugging ball by 21.6deg at 6 u/s and 63.0deg at
// 20 u/s - speed-dependent, which no cushion does. Fixing that
// means giving physics an angled jaw to match. It could not be
// done while the geometry being matched was itself asymmetric and
// half-buried. This suite exists to keep that target trustworthy.
//
// Assertions measure WORLD-SPACE MESH VERTICES wherever a mesh
// exists, not just the constants that positioned them.
//
// ---- 2026-12-07: TWO KINDS OF FACING, ON PURPOSE ----
//
// The side pockets now follow the rule books: a 104 degree cut
// (SIDE_FACING_MITRE, 76 degrees from the rail) on a narrower
// mouth, while the corners keep FACING_MITRE. So there are now two
// families of facing by design, and the checks that guard against
// the old bug's two ACCIDENTAL families compare like with like:
// F1 holds each facing to its own kind's angle, and E2 requires
// the eight corners to match each other and the four sides to
// match each other. The bevel makes a 76 degree facing overhang
// the nose plane by a hair less than a 45 degree one (1.97e-4),
// which is the whole of the difference E2 used to report.
//
// Run: node src/game3d/tests/CushionFacingGeometryTest.js

import * as THREE from "three";

import PoolTable, {
    TABLE,
    TABLE_VISUAL,
    FACING_MITRE,
    SIDE_FACING_MITRE,
    pocketPositions,
    isCornerPocket,
    cushionSegments,
    cushionFacings
} from "../table/PoolTable.js";

import { BALL_RADIUS } from "../physics/PhysicsConstants.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const f = (n, d = 5) => (Number.isFinite(n) ? n.toFixed(d) : "n/a");

const HALF_WIDTH = TABLE.PLAY_WIDTH / 2;
const HALF_LENGTH = TABLE.PLAY_LENGTH / 2;

// ---- tolerances, and where they come from ----
//
// GEOMETRIC: the definition is pure arithmetic on table
// constants, so agreement is limited only by double-precision
// rounding. Measured mirror error is 4.44e-16; 1e-9 leaves nine
// orders of headroom and still fails on any real displacement.
const EXACT = 1e-9;
//
// MESH: ExtrudeGeometry is built with bevelSize CUSHION_BEVEL,
// which grows the profile outward in every direction. The
// straight cushions carry the same overhang - measured 0.00082
// past the nose plane - so it is a property of the shipped
// cushion shape, not slack chosen to make a test pass. Any
// facing displacement worth catching is 0.15556, two orders
// larger.
const BEVEL = 0.012;
//
// MESH EQUALITY: BufferAttribute stores vertices as Float32Array.
// At the coordinate magnitudes here (up to 5.3) one float32 ulp
// is about 5 * 1.19e-7 = 6e-7, so two geometrically identical
// vertices can differ by that much after the world transform.
// 1e-6 is the representation limit, not a chosen slack - the
// displacement this suite exists to catch is 0.15556, five
// orders larger. Measured spread on the corrected geometry:
// 4.79e-9.
const MESH_EXACT = 1e-6;

// The signature of the bug: length * sin(45deg).
const BURIAL = Math.max(
    0.08,
    TABLE_VISUAL.POCKET_MOUTH - TABLE_VISUAL.POCKET_MOUTH_RADIUS
) * Math.sin(Math.PI / 4);

// ------------------------------------------------------------

const DEFS = cushionFacings();

const table = new PoolTable({ cueRack: false });
table.group.updateMatrixWorld(true);

const MESHES = [];
table.group.traverse((o) => {
    if (o.name === "CushionFacing") {
        MESHES.push(o);
    }
});

/** World-space vertices of one mesh, in the band a ball occupies. */
function ballBandVertices(mesh) {

    const out = [];
    const position = mesh.geometry.attributes.position;
    const v = new THREE.Vector3();

    for (let i = 0; i < position.count; i += 1) {

        v.fromBufferAttribute(position, i)
            .applyMatrix4(mesh.matrixWorld);

        if (v.y < 0 || v.y > 2 * BALL_RADIUS) {
            continue;
        }

        out.push({ x: v.x, y: v.y, z: v.z });

    }

    return out;

}

/**
 * Which rail a facing belongs to, taken from its own outward
 * normal rather than guessed from the anchor.
 *
 * Guessing was wrong: a corner SHORT-rail facing is anchored at
 * x = 2.0425, only 0.3575 from the long-rail plane, so a distance
 * test misfiled all four of them and measured them against a
 * plane they have nothing to do with. The definition already
 * states the answer.
 */
function onLongRail(def) {
    return Math.abs(def.outward.x) > 0.5;
}

/** Distance from a point to that facing's own nose plane. */
function toNosePlane(def, p) {
    return onLongRail(def)
        ? Math.abs(Math.abs(p.x) - HALF_WIDTH)
        : Math.abs(Math.abs(p.z) - HALF_LENGTH);
}

/** How far inside the playing rectangle a point sits. */
function intrusion(p) {
    return Math.min(
        HALF_WIDTH - Math.abs(p.x),
        HALF_LENGTH - Math.abs(p.z)
    );
}

const VERTS = MESHES.map(ballBandVertices);

console.log("\nCUSHION FACING GEOMETRY\n");

console.log(
    `  FACING_MITRE ${f(FACING_MITRE * 180 / Math.PI, 2)} deg, ` +
    `length ${f(DEFS[0].length)}, ` +
    `burial signature ${f(BURIAL)} u`
);

// ============================================================
section("A/B/I/J. twelve facings, two per pocket, all quadrants");
// ============================================================

check(
    "A1. exactly 12 facing definitions",
    DEFS.length === 12,
    `${DEFS.length}`
);

check(
    "A2. exactly 12 facing meshes in the built table",
    MESHES.length === 12,
    `${MESHES.length}`
);

{
    const perPocket = new Map();

    for (const d of DEFS) {
        perPocket.set(d.pocket, (perPocket.get(d.pocket) || 0) + 1);
    }

    check(
        "B1. every one of the six pockets has exactly two facings",
        perPocket.size === 6 &&
        [...perPocket.values()].every((n) => n === 2),
        [...perPocket.entries()]
            .map(([k, n]) => `${k}:${n}`).join(" ")
    );

    const corners = DEFS.filter((d) => d.corner).length;

    check(
        "I1. both pocket types are covered - 8 corner facings, " +
        "4 side facings",
        corners === 8 && DEFS.length - corners === 4,
        `${corners} corner, ${DEFS.length - corners} side`
    );

    // All four quadrants, from the corner anchors.
    const quadrants = new Set(
        DEFS.filter((d) => d.corner).map(
            (d) => `${Math.sign(d.anchor.x)},${Math.sign(d.anchor.z)}`
        )
    );

    check(
        "J1. all four table quadrants carry corner facings",
        quadrants.size === 4,
        [...quadrants].join(" ")
    );

    const rails = new Set(
        DEFS.filter((d) => !d.corner).map(
            (d) => Math.sign(d.anchor.x)
        )
    );

    check(
        "J2. both long rails carry side-pocket facings",
        rails.size === 2,
        [...rails].join(" ")
    );
}

// ============================================================
section("D/E. every facing reaches the cushion nose plane");
// ============================================================
//
// The contact plane is stated once, in cushionFacings(): the nose
// edge begins at the point where the straight cushion stops.
//
// MUTATION: restore the unsigned swing, or displace any single
// facing, and D1/D2/E1 fail.

{
    let worstAnchor = 0;
    let worstSegment = 0;

    const segments = cushionSegments();

    for (const d of DEFS) {

        // Distance from the anchor to its own rail's nose plane.
        worstAnchor = Math.max(
            worstAnchor, toNosePlane(d, d.anchor)
        );

        // And the anchor must be an actual straight-cushion END,
        // not merely somewhere on the plane.
        let best = Infinity;

        for (const s of segments) {

            const ends = s.axis === "x"
                ? [
                    { x: s.x > 0 ? HALF_WIDTH : -HALF_WIDTH,
                        z: s.z - s.sizeZ / 2 },
                    { x: s.x > 0 ? HALF_WIDTH : -HALF_WIDTH,
                        z: s.z + s.sizeZ / 2 }
                ]
                : [
                    { x: s.x - s.sizeX / 2,
                        z: s.z > 0 ? HALF_LENGTH : -HALF_LENGTH },
                    { x: s.x + s.sizeX / 2,
                        z: s.z > 0 ? HALF_LENGTH : -HALF_LENGTH }
                ];

            for (const e of ends) {
                best = Math.min(
                    best,
                    Math.hypot(e.x - d.anchor.x, e.z - d.anchor.z)
                );
            }

        }

        worstSegment = Math.max(worstSegment, best);

    }

    check(
        "D1. all 12 anchors lie exactly on their rail's nose plane",
        worstAnchor < EXACT,
        `worst ${worstAnchor.toExponential(2)} u`
    );

    check(
        "D2. and each anchor IS a straight-cushion endpoint from " +
        "cushionSegments()",
        worstSegment < EXACT,
        `worst ${worstSegment.toExponential(2)} u`
    );

    // The mesh confirms it independently.
    let worstMesh = 0;

    VERTS.forEach((verts, i) => {

        let closest = Infinity;

        for (const v of verts) {
            closest = Math.min(
                closest, toNosePlane(DEFS[i], v)
            );
        }

        worstMesh = Math.max(worstMesh, closest);

    });

    check(
        "D3. every facing MESH has vertices on the nose plane " +
        "(within the bevel)",
        worstMesh <= BEVEL,
        `worst ${f(worstMesh)} u, bevel ${BEVEL}`
    );

    check(
        `E1. no facing is buried - none sits the ${f(BURIAL, 5)}u ` +
        "signature back from the plane",
        worstMesh < BURIAL * 0.5,
        `worst ${f(worstMesh)} vs burial ${f(BURIAL)}`
    );

    // The old bug split the twelve into two families. Uniformity
    // catches that even if some future change moves them all.
    // Compared within each kind: corners and sides are cut at
    // different angles on purpose, and the bevel overhangs the
    // nose plane by a slightly different amount at each angle.
    const reach = VERTS.map((verts, i) =>
        Math.min(...verts.map((v) => toNosePlane(DEFS[i], v))));

    const spreadOf = (corner) => {
        const r = reach.filter((_, i) => DEFS[i].corner === corner);
        return Math.max(...r) - Math.min(...r);
    };

    check(
        "E2. and each kind reaches it by the SAME amount - eight " +
        "corners alike, four sides alike, no accidental family",
        spreadOf(true) < MESH_EXACT && spreadOf(false) < MESH_EXACT,
        `corner spread ${spreadOf(true).toExponential(2)}, ` +
        `side spread ${spreadOf(false).toExponential(2)}`
    );

    // And the two kinds differ by less than the bevel - far below
    // the 0.15556 burial the old two families were apart.
    const kinds =
        Math.max(...reach) - Math.min(...reach);

    check(
        "E3. and corners and sides differ by less than the bevel",
        kinds < BEVEL,
        `${kinds.toExponential(2)} vs bevel ${BEVEL}`
    );
}

// ============================================================
section("C. the two facings at each pocket are mirror images");
// ============================================================
//
// Side pockets mirror about the z = pocket.z line; corner pockets
// mirror about the 45 degree diagonal through the corner point.
//
// MUTATION: flip the correction for one facing family and C1
// fails on the pockets that family belongs to.

{
    let worst = 0;
    const offenders = [];

    pocketPositions().forEach((p, index) => {

        const pair = DEFS.filter((d) => d.pocket === index);

        const sx = Math.sign(p.x);
        const sz = Math.sign(p.z);

        const mirror = isCornerPocket(p)
            // Reflect across the corner diagonal: the offsets from
            // the corner point swap axes.
            ? (pt) => ({
                x: p.x + (pt.z - p.z) * sx * sz,
                z: p.z + (pt.x - p.x) * sx * sz
            })
            // Side pocket: reflect in z about the pocket line.
            : (pt) => ({ x: pt.x, z: 2 * p.z - pt.z });

        for (const [a, b] of [[0, 1], [1, 0]]) {

            const mA = mirror(pair[a].anchor);
            const mN = mirror(pair[a].noseEnd);

            const dA = Math.hypot(
                mA.x - pair[b].anchor.x, mA.z - pair[b].anchor.z
            );

            const dN = Math.hypot(
                mN.x - pair[b].noseEnd.x, mN.z - pair[b].noseEnd.z
            );

            const d = Math.max(dA, dN);

            if (d > worst) {
                worst = d;
            }

            if (d >= EXACT) {
                offenders.push(`pocket ${index}`);
            }

        }

    });

    check(
        "C1. both facings of every pocket are exact mirror images",
        worst < EXACT,
        `worst ${worst.toExponential(2)} u ` +
        `at ${[...new Set(offenders)].join(", ")}`
    );

    // And the four corners agree with each other, and the two
    // side pockets with each other.
    const shape = (d) => [
        Math.abs(d.noseEnd.x - d.anchor.x).toFixed(9),
        Math.abs(d.noseEnd.z - d.anchor.z).toFixed(9)
    ].join("/");

    const cornerShapes = new Set(
        DEFS.filter((d) => d.corner).map(shape)
    );

    const sideShapes = new Set(
        DEFS.filter((d) => !d.corner).map(shape)
    );

    check(
        "C2. all eight corner facings are the same shape",
        cornerShapes.size === 1,
        [...cornerShapes].join(" ")
    );

    check(
        "C3. all four side facings are the same shape",
        sideShapes.size === 1,
        [...sideShapes].join(" ")
    );

    // ---- C4 EXISTS BECAUSE C1 WAS NOT ENOUGH ----
    //
    // C1 compares the NOSE EDGE, which lives in the definition.
    // Flipping which end of that edge the extrusion starts from
    // leaves the edge untouched while swinging the rubber body to
    // the wrong side - and the mutation that does exactly that
    // walked straight through C1. The mesh has to be compared
    // too, so this mirrors the actual vertex cloud.
    let worstMesh = 0;

    pocketPositions().forEach((p, index) => {

        const idx = DEFS
            .map((d, i) => (d.pocket === index ? i : -1))
            .filter((i) => i >= 0);

        const sx = Math.sign(p.x);
        const sz = Math.sign(p.z);

        const mirror = isCornerPocket(p)
            ? (pt) => ({
                x: p.x + (pt.z - p.z) * sx * sz,
                z: p.z + (pt.x - p.x) * sx * sz
            })
            : (pt) => ({ x: pt.x, z: 2 * p.z - pt.z });

        const centroid = (verts) => verts.reduce(
            (a, v) => ({
                x: a.x + v.x / verts.length,
                z: a.z + v.z / verts.length
            }),
            { x: 0, z: 0 }
        );

        const a = mirror(centroid(VERTS[idx[0]]));
        const b = centroid(VERTS[idx[1]]);

        worstMesh = Math.max(
            worstMesh, Math.hypot(a.x - b.x, a.z - b.z)
        );

    });

    check(
        "C4. and the MESHES mirror too, not just the nose edges",
        worstMesh < MESH_EXACT,
        `worst centroid mismatch ${worstMesh.toExponential(2)} u`
    );
}

// ============================================================
section("F. the mitre is the intended angle");
// ============================================================
//
// MUTATION: change FACING_MITRE or SIDE_FACING_MITRE and F1
// fails.

{
    let worst = 0;

    for (const d of DEFS) {

        const want = d.corner ? FACING_MITRE : SIDE_FACING_MITRE;

        const cos =
            d.noseDir.x * d.toward.x + d.noseDir.z * d.toward.z;

        worst = Math.max(
            worst,
            Math.abs(Math.acos(cos) - want),
            // and the facing reports the angle it was cut at
            Math.abs(d.mitre - want)
        );

    }

    check(
        `F1. every nose edge sits at its kind's mitre to its rail - ` +
        `corners FACING_MITRE (${f(FACING_MITRE * 180 / Math.PI, 2)} ` +
        `deg), sides SIDE_FACING_MITRE ` +
        `(${f(SIDE_FACING_MITRE * 180 / Math.PI, 2)} deg)`,
        worst < EXACT,
        `worst error ${worst.toExponential(2)} rad`
    );

    check(
        "F2. and FACING_MITRE is still the 45 degree classic mitre",
        Math.abs(FACING_MITRE - Math.PI / 4) < EXACT,
        `${f(FACING_MITRE * 180 / Math.PI, 4)} deg`
    );

    // The rule books state the cut as the angle between the nose
    // and the facing, measured through the rubber: 180 minus the
    // angle from the rail. WPA 104 (+1), BCA 103 (+-2).
    const sideCut = 180 - SIDE_FACING_MITRE * 180 / Math.PI;

    check(
        "F2b. and SIDE_FACING_MITRE is the WPA side cut, 104 " +
        "degrees through the rubber",
        Math.abs(sideCut - 104) < EXACT,
        `${f(sideCut, 4)} deg`
    );

    // The nose edge must angle INTO the rail, never across the
    // cloth - that is what makes the mouth open outward.
    let inward = 0;

    for (const d of DEFS) {
        if (
            d.noseDir.x * d.outward.x +
            d.noseDir.z * d.outward.z <= 0
        ) {
            inward += 1;
        }
    }

    check(
        "F3. and every nose edge runs back INTO the rail",
        inward === 0,
        `${inward} facings angle across the cloth`
    );
}

// ============================================================
section("G/H. nothing reaches the cloth or the mouth");
// ============================================================
//
// MUTATION: move a facing 0.1u into the rail and G2 fails; move
// one toward the cloth and H1 fails.

{
    let worstIntrusion = -Infinity;
    let offenders = 0;

    for (const verts of VERTS) {
        for (const v of verts) {
            const i = intrusion(v);
            if (i > worstIntrusion) {
                worstIntrusion = i;
            }
            if (i > BEVEL) {
                offenders += 1;
            }
        }
    }

    check(
        "H1. no facing vertex reaches into the playing area " +
        "beyond the bevel",
        offenders === 0,
        `${offenders} vertices, worst ${f(worstIntrusion)} u`
    );

    check(
        "H2. and that overhang is the shipped bevel, not slack",
        worstIntrusion > 0 && worstIntrusion < BEVEL,
        `${f(worstIntrusion)} u vs CUSHION_BEVEL ${BEVEL}`
    );

    // Every facing must stay within the rail band: between the
    // nose plane and the outer edge of the rail.
    const railOuter = TABLE.RAIL_WIDTH;

    let outside = 0;
    let worstDepth = 0;

    VERTS.forEach((verts, i) => {

        for (const v of verts) {

            const depth = onLongRail(DEFS[i])
                ? Math.abs(v.x) - HALF_WIDTH
                : Math.abs(v.z) - HALF_LENGTH;

            worstDepth = Math.max(worstDepth, depth);

            if (depth > railOuter) {
                outside += 1;
            }

        }

    });

    check(
        "G1. every facing stays inside the rail band",
        outside === 0,
        `${outside} vertices past ${railOuter}, ` +
        `deepest ${f(worstDepth)} u`
    );

    // ---- WHAT G2 ACTUALLY HAS TO TEST ----
    //
    // First written as "deepest < BURIAL", which was meaningless:
    // the wedge legitimately reaches
    // (length + CUSHION_DEPTH) * sin(45deg) = 0.283 into the rail,
    // deeper than the 0.15556 burial signature, so the bound was
    // unrelated to the quantity. G1 already caps depth at the rail
    // band.
    //
    // The displacement bug produced TWO FAMILIES of facing, so
    // what catches it is uniformity: every facing must sit at the
    // same depth as every other. Moving any single one - by
    // 0.15556 or by 0.1 - breaks this immediately.
    const depths = VERTS.map((verts, i) => Math.max(
        ...verts.map((v) => onLongRail(DEFS[i])
            ? Math.abs(v.x) - HALF_WIDTH
            : Math.abs(v.z) - HALF_LENGTH)
    ));

    check(
        "G2. all twelve facings sit at the SAME depth in the rail",
        Math.max(...depths) - Math.min(...depths) < MESH_EXACT,
        `spread ${(Math.max(...depths) - Math.min(...depths))
            .toExponential(2)}, deepest ${f(worstDepth)}`
    );
}

// ------------------------------------------------------------
// Measurements, for the record.
// ------------------------------------------------------------

console.log(
    "\n   # pk  type    tag   yaw      nose start" +
    "          nose end            toPlane   intrusion"
);

DEFS.forEach((d, i) => {

    const reach = Math.min(
        ...VERTS[i].map((v) => toNosePlane(d, v))
    );

    const intr = Math.max(...VERTS[i].map(intrusion));

    console.log(
        `  ${String(i).padStart(2)} ${d.pocket}  ` +
        `${(d.corner ? "corner" : "side  ")}  ${d.tag.padEnd(5)} ` +
        `${(d.yaw * 180 / Math.PI).toFixed(1).padStart(6)}  ` +
        `(${f(d.anchor.x, 4)}, ${f(d.anchor.z, 4)})  ` +
        `(${f(d.noseEnd.x, 4)}, ${f(d.noseEnd.z, 4)})  ` +
        `${f(reach)}   ${f(intr)}`
    );

});

table.dispose();

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
