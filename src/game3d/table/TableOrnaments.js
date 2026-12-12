import * as THREE from "three";

// ============================================================
// TABLE ORNAMENTS
// ============================================================
//
// Decorative geometry for the premium table: cast-metal corner
// flourishes, pocket surrounds, rail medallions and studs.
//
// All shapes are authored in 2D and extruded with a bevel, which
// is what makes them read as cast and polished rather than
// stamped from flat plate. Geometry is built once and shared -
// four corner ornaments are the same buffer with different
// transforms, not four copies.
//
// Pure geometry: no DOM, no textures, so this stays importable
// in the headless physics tests.

/**
 * A symmetric acanthus-style flourish, the corner ornament.
 *
 * Authored in XY around the origin, spanning roughly 1.0 x 0.55,
 * with the "point" toward -Y so it can be aimed into the table
 * corner. Scale at the call site.
 */
export function createFlourishShape() {

    const shape = new THREE.Shape();

    // Central spine, sweeping out to one side...
    shape.moveTo(0, -0.28);

    shape.bezierCurveTo(
        0.16, -0.22,
        0.30, -0.06,
        0.34, 0.10
    );

    // ...into the outer scroll curl.
    shape.bezierCurveTo(
        0.44, 0.06,
        0.52, 0.12,
        0.50, 0.21
    );

    shape.bezierCurveTo(
        0.48, 0.29,
        0.38, 0.32,
        0.31, 0.27
    );

    // Upper leaf.
    shape.bezierCurveTo(
        0.26, 0.36,
        0.14, 0.40,
        0.05, 0.35
    );

    shape.lineTo(0, 0.33);

    // Mirror back down the other side.
    shape.lineTo(-0.05, 0.35);

    shape.bezierCurveTo(
        -0.14, 0.40,
        -0.26, 0.36,
        -0.31, 0.27
    );

    shape.bezierCurveTo(
        -0.38, 0.32,
        -0.48, 0.29,
        -0.50, 0.21
    );

    shape.bezierCurveTo(
        -0.52, 0.12,
        -0.44, 0.06,
        -0.34, 0.10
    );

    shape.bezierCurveTo(
        -0.30, -0.06,
        -0.16, -0.22,
        0, -0.28
    );

    return shape;

}

/**
 * The small four-lobed medallion repeated along the rails,
 * echoing the diamond sights in the reference but read as an
 * inlaid metal rosette.
 */
export function createMedallionShape(waist = 0.16) {

    const shape = new THREE.Shape();

    const r = 0.5;

    // `waist` pulls the four sides in toward the centre. 0.16 is
    // the original four-pointed star; 0.25 puts each curve's control
    // point on the chord, so the sides are straight and the shape
    // is a plain diamond.

    shape.moveTo(0, r);

    shape.quadraticCurveTo(waist, waist, r, 0);
    shape.quadraticCurveTo(waist, -waist, 0, -r);
    shape.quadraticCurveTo(-waist, -waist, -r, 0);
    shape.quadraticCurveTo(-waist, waist, 0, r);

    return shape;

}

const EXTRUDE_LOW = {
    bevelEnabled: true,
    bevelSegments: 1,
    curveSegments: 5
};

/**
 * Extrudes an ornament shape flat, lying in the XZ plane with
 * its thickness along +Y, ready to sit on a rail.
 */
export function extrudeFlat(shape, thickness, bevel) {

    const geometry = new THREE.ExtrudeGeometry(shape, {
        depth: thickness,
        bevelThickness: bevel,
        bevelSize: bevel,
        ...EXTRUDE_LOW
    });

    // Extrusion runs along +Z; lay it flat so it runs along +Y.
    geometry.rotateX(-Math.PI / 2);

    geometry.computeVertexNormals();

    return geometry;

}

/**
 * Turned leg profile, revolved into a piece of furniture rather
 * than a cylinder. Points are radius/height pairs from the foot
 * up to where it meets the cabinet.
 *
 * @param {number} height
 * @param {number} maxRadius
 */
export function createLegProfile(height, maxRadius) {

    const r = maxRadius;

    // [radius fraction, height fraction] up the leg.
    const profile = [
        [0.00, 0.000],
        [0.92, 0.000],
        [0.98, 0.030],
        [0.88, 0.060],   // foot collar
        [0.62, 0.090],
        [0.58, 0.230],
        [0.72, 0.290],   // lower bulb
        [0.60, 0.350],
        [0.50, 0.560],
        [0.56, 0.640],   // waist ring
        [0.48, 0.690],
        [0.52, 0.880],
        [0.74, 0.940],   // capital
        [0.86, 0.975],
        [0.90, 1.000],
        [0.00, 1.000]
    ];

    return profile.map(
        ([rf, hf]) => new THREE.Vector2(rf * r, hf * height)
    );

}
