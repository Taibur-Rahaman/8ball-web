import * as THREE from "three";

import {
    getTableMaterials,
    DEFAULT_CLOTH,
    createClothArtTexture,
    createPocketHoleTexture
} from "./TableMaterials.js";

import {
    createFlourishShape,
    createMedallionShape,
    extrudeFlat,
    createLegProfile
} from "./TableOrnaments.js";

import { getRailSkin, disposeRailSkins } from "./RailSkins.js";

// ============================================================
// POOL TABLE - premium ornate build
// ============================================================
//
// Layered construction, outermost first:
//
//   LEGS -> CABINET -> APRON -> RAIL (the whole timber top)
//        -> INSERT BAND -> ORNAMENT -> CUSHION -> CLOTH -> POCKET
//
// The ARENA pass (2026-12) restyled what is seen from above to the
// design canvas's table: see VISUAL_POCKET, _innerRailPath,
// _buildPockets and _buildArenaSkin. It changed no collider input.
//
// Layout: playing surface lies in the XZ plane, Y is up.
//   X = table width  (4.8)
//   Z = table length (9.6)
// Origin (0, 0, 0) is the centre of the playing surface, and the
// cloth's top face is exactly y = 0.
//
// ------------------------------------------------------------
// CONTRACT WITH PHYSICS - do not break
// ------------------------------------------------------------
// PhysicsWorld3D.js imports TABLE and pocketPositions() from this
// file and builds every collider from them. The values in TABLE
// must not change, or the physics moves with them.
//
// Visual-only measurements live in TABLE_VISUAL and are all
// *derived* from TABLE, never substituted for it.
//
// The cushion contact plane is the critical alignment: physics
// puts flat walls at x = +/-PLAY_WIDTH/2 and z = +/-PLAY_LENGTH/2.
// The visual cushion's nose sits exactly there, and the extrude
// bevel is compensated for (see CUSHION_BEVEL below) - without
// that correction the rubber creeps inside the wall and balls
// appear to sink into it.

export const TABLE = Object.freeze({
    // Playing area - the felt inside the cushions. 2:1 ratio,
    // matching a regulation table.
    PLAY_WIDTH: 4.8,
    PLAY_LENGTH: 9.6,

    // Cloth slab thickness. Surface sits at y = 0.
    CLOTH_THICKNESS: 0.3,

    // Rails (cushions + timber) around the playing area.
    RAIL_WIDTH: 0.5,
    RAIL_HEIGHT: 0.32,

    // Pockets.
    //
    // 0.28 -> 0.1375. This is the ONE physics-affecting value
    // changed in this pass, and only because leaving it caused a
    // measurable gameplay inconsistency: PhysicsWorld3D builds
    // the sensors from this radius, and a 0.28 sensor fires when
    // the ball centre is 0.388 from the pocket - 0.251 further
    // out than the 0.1375 visual mouth. Balls vanished on open
    // cloth, a full ball-diameter clear of the hole.
    //
    // Now sensor radius == visual mouth radius exactly, so the
    // sensor fires as the ball reaches the opening it can see.
    // Opening diameter 0.275 against a 0.216 ball = 1.27x. (The
    // game ball is 0.2732 since 2026-12-07, 26.5% over regulation
    // - it was 0.2484, +15%, the day before; the pockets were
    // deliberately left as they are both times - see
    // BALL_SIZE_SCALE in PhysicsConstants.)
    //
    // Nothing else in TABLE changed: play area is still
    // 4.8 x 9.6, cushion walls still at +/-2.4 and +/-4.8.
    POCKET_RADIUS: 0.1375,
    POCKET_DEPTH: 0.35,

    // Outer body below the rails.
    BASE_HEIGHT: 0.9
});

// ------------------------------------------------------------
// Visual-only dimensions, all derived from TABLE
// ------------------------------------------------------------

export const TABLE_VISUAL = Object.freeze({
    // Kept for anything that still reads it. The cloth itself now
    // runs under the whole timber top (see _buildCloth), so every
    // pocket hole is cut as a complete shape inside it.
    CLOTH_OVERHANG: TABLE.RAIL_WIDTH,

    // ---- cushion ----
    // A real cushion nose strikes the ball at roughly 63% of its
    // diameter - high enough to stop it climbing, low enough that
    // it does not tower over it. Ball diameter is 0.216, so:
    //
    //   0.216 * 0.635 = 0.137
    //
    // That is the regulation ball. The game's balls have been
    // larger since 2026-12-06 (x1.32825 since 2026-12-07), which
    // puts this nose at about 48% of one.
    // It is drawing only - the physics cushion is a full-height
    // wall - and the overhead camera cannot show the height, so it
    // was left alone.
    //
    // Previously RAIL_HEIGHT * 0.60 = 0.192, which is 89% of a
    // ball - a wall rather than a cushion, and the main reason
    // the rail and rubber read as one solid block.
    CUSHION_NOSE_HEIGHT: 0.137,

    // How far the rubber extends back into the rail. Kept well
    // under half the rail width so timber remains the dominant
    // material: 0.18 rubber against 0.32 of visible wood.
    CUSHION_DEPTH: 0.18,

    // Undercut at the base. The ball touches the nose, not the
    // bottom edge - the rubber overhangs the cloth slightly.
    CUSHION_UNDERCUT: 0.022,

    // Timber beyond the cushion, where sights and ornament sit.
    // Wood visible between the rubber and the outer frame.
    RAIL_TOP_WIDTH: TABLE.RAIL_WIDTH - 0.18,

    // ---- ARENA (2026-12): THE DESIGN BOARD'S BORDER ----
    //
    // The Arena board (GameplayPortrait) puts the table's outer
    // edge 33 design units outside the cushion nose: 11 of cushion
    // and 22 of rail, so 0.6 here. The timber top now runs all the
    // way to that edge (see _buildRails), so FRAME_WIDTH is just
    // the last 0.1 of it and no separate frame bars are built. It
    // was 0.30, which with the 0.30 cabinet below made the border
    // 1.1 deep: a heavy frame and a small cloth on a phone.
    FRAME_WIDTH: 0.10,
    FRAME_HEIGHT: TABLE.RAIL_HEIGHT * 1.12,

    // ---- CP324: THE VISIBLE RAIL SURFACE ----
    //
    // _buildRails() extrudes the timber to TABLE.RAIL_HEIGHT with
    // a bevel, and ExtrudeGeometry adds bevelThickness at BOTH
    // ends of the depth. So the timber does not span 0..0.32 as
    // that method's own comment claims - it spans
    //
    //     -RAIL_BEVEL  ..  RAIL_HEIGHT + RAIL_BEVEL
    //
    // and the surface a player actually sees is 0.338, not 0.32.
    //
    // Every decoration - inlay, accent, sights, sockets, studs,
    // ornament - was authored as a small offset from RAIL_HEIGHT,
    // i.e. from a surface 18 mm BELOW the real one, so six of the
    // seven were extruded inside solid timber and none of them
    // rendered. CP270 shipped the whole venue decoration ladder
    // invisible; CP317, CP319, CP321 and CP322 then each adjusted
    // a material on meshes the player could not see.
    //
    // These two constants exist so that never depends on anyone
    // remembering the bevel again: RAIL_BEVEL is the single value
    // _buildRails() extrudes with, and RAIL_SURFACE_Y is the only
    // datum a decoration may be positioned from.
    //
    // RAIL_BEVEL is a VISUAL value. TABLE.RAIL_HEIGHT is the
    // collider input and is deliberately untouched - the rail and
    // cushion colliders are built from it in PhysicsWorld3D and
    // the COLLIDER digest is asserted unchanged across this
    // change.
    RAIL_BEVEL: 0.018,

    get RAIL_SURFACE_Y() {
        return TABLE.RAIL_HEIGHT + this.RAIL_BEVEL;
    },

    // Contrasting inlay band along the rail top.
    INSERT_WIDTH: 0.055,

    TRIM_HEIGHT: 0.06,

    // Negative: the cabinet now sits UNDER the rail's rounded
    // corners instead of sticking out past them, the way a modern
    // table's top overhangs its body. -0.15 keeps the cabinet's
    // square corner inside the 0.436 rounding seen from above.
    CABINET_OVERHANG: -0.15,

    // The board's rounded outer corner: rx 24 design units.
    OUTER_CORNER_RADIUS: 0.436,

    // Legs.
    LEG_HEIGHT: 2.2,
    LEG_RADIUS: 0.30,
    LEG_INSET: 0.62,

    // Visible pocket opening RADIUS, cut into the inner edge of
    // the continuous rail. Derived from TABLE.POCKET_RADIUS so
    // the mouth and the Rapier sensor cannot drift apart again.
    POCKET_MOUTH_RADIUS: TABLE.POCKET_RADIUS,

    // Where the cushion rubber terminates either side of a
    // pocket. Wider than the mouth so the rubber angles into the
    // opening instead of stopping flush with it.
    POCKET_MOUTH: TABLE.POCKET_RADIUS * 2.6,

    // ---- 2026-12-07: THE SIDE POCKETS TO REGULATION ----
    //
    // Was 1.14, which put the side cushions' tips 0.815 apart -
    // 3.0 ball widths - with the same 45-degree jaws as a corner,
    // so a side pocket was a wide funnel half again the size of a
    // corner. The governing bodies say otherwise (WPA equipment
    // specifications; BCA pocket specifications):
    //
    //               WPA              BCA              here, now
    //   mouth       5 to 5 1/8 in    4 7/8 to 5 5/8   0.627 = 2.30 balls
    //               2.22-2.28 balls  2.17-2.50 balls  (was 3.0)
    //   jaw angle   104 deg (+1)     103 deg (+-2)    104 deg
    //   shelf       0 to 3/8 in      0 to 3/8 in      the hole starts
    //                                                 0.041 back = 0.34 in
    //
    // (a 2 1/4 in ball, so 1 in = 0.4444 ball widths.)
    //
    // The mouth is not a free number: it is the one that, with the
    // jaw at 104 degrees, lands each jaw's back end exactly on the
    // outline of the side hole the table draws (VISUAL_POCKET),
    // at the cushion's back line - cushion and hole meet, as the
    // corners' do. The corners are untouched.
    SIDE_POCKET_EXTRA: 0.8775,
    POCKET_SHAFT_DEPTH: TABLE.POCKET_DEPTH * 2.2,

    // Ornament.
    // Shrunk substantially. At 1.05 / 0.62 these read as
    // separate silver blobs sitting on the table rather than
    // inlay following the rail. Ornament should enhance the
    // table, not compete with the playing surface.
    CORNER_ORNAMENT_SCALE: 0.36,
    POCKET_ORNAMENT_SCALE: 0.30,
    // Thinner too, so they sit flush rather than proud.
    ORNAMENT_THICKNESS: 0.016,

    // ---- CP325: THE ORNAMENT'S OWN EXTRUDE BEVEL ----
    //
    // extrudeFlat() bevels the flourish, and the bevel adds to the
    // shape's height, so an ornament reaches
    //
    //     ORNAMENT_THICKNESS + ORNAMENT_BEVEL   ( = 0.028 )
    //
    // above its own origin BEFORE scaling. Named here because
    // _buildOrnaments() now needs it to seat the ornaments, and a
    // second hand-written 0.012 is how CP270's bevel mistake
    // happened the first time.
    ORNAMENT_BEVEL: 0.012,

    // The board's diamond is 6.4 units corner to corner.
    DIAMOND_SIZE: 0.058,
    STUD_RADIUS: 0.028,

    BEVEL: 0.022
});

// ExtrudeGeometry's bevel grows the profile outward in every
// direction, so a nose authored at local x = 0 lands at
// x = -bevelSize. Compensated in _buildCushions.
const CUSHION_BEVEL = 0.012;

const SEG = {
    pocketRadial: 28,
    torusTube: 10,
    lathe: 16,
    bevel: 2
};

/**
 * Six-pocket positions in the XZ plane: four corners plus two
 * middle pockets on the long rails.
 *
 * Consumed by PhysicsWorld3D to place the pocket sensors, so
 * visuals and sensors cannot drift apart.
 */
export function pocketPositions() {

    const x = TABLE.PLAY_WIDTH / 2;
    const z = TABLE.PLAY_LENGTH / 2;

    return [
        { x: -x, z: -z },   // corner
        { x: x, z: -z },   // corner
        { x: -x, z: 0 },   // side
        { x: x, z: 0 },   // side
        { x: -x, z: z },   // corner
        { x: x, z: z }    // corner
    ];

}

/** Corner pockets face diagonally inward; side pockets across. */
export function isCornerPocket(position) {
    return Math.abs(position.z) > 1e-6;
}

// ============================================================
// VISIBLE POCKETS (ARENA, 2026-12) - VISUAL ONLY
// ============================================================
//
// The holes a player SEES, not the ones a ball falls into. The
// physics keeps pocketPositions(), POCKET_RADIUS and the facings
// exactly as they are (the collider digest pins them); these
// shapes only cut the rail and the cloth and place the pocket
// meshes.
//
// Measured off the Arena design board (GameplayPortrait.dc.html).
// Its play area, cushion nose to cushion nose, is 264 x 550 units,
// so one design unit is 4.8 / 264 of a world unit here:
//
//   corner  black hole r 18.5, brown rim r 21, centred 8 units
//           out from the play corner on both axes
//   side    black hole an ellipse 14.5 across by 18 along, rim
//           16 by 20, centred 15 units out from the cushion nose
//
// Then fitted to THIS table's jaws, which the physics owns:
//
//   corner  sits 0.14 out rather than the board's 0.145, so the
//           hole contains the physics capture circle (asserted in
//           TablePocketVisualTest) and both jaw tips land on its
//           rim. A corner ball can only vanish where black is drawn.
//   side    ROUND, r 0.27, centred 0.21 out (Batch F, Sir
//           22 Dec: the middle pockets looked crooked/bent). It was
//           a 0.25 x 0.30 ellipse centred 0.291 out: elongated
//           along the rail, wholly behind the cushion nose, its
//           black core shifted by the hole texture and a bright
//           silver collar crescent on the outer side - together
//           they read as a bent eye, not a pocket, in every
//           orientation. A circle centred nearer the nose line
//           reads like the FinalMatch board's side pockets and
//           like the corners. The regulation jaws are untouched
//           (SIDE_POCKET_EXTRA, SIDE_FACING_MITRE): each jaw tip
//           (back line, 0.2688 along) still lands on this circle's
//           outline - dx -0.03, dz 0.2688, r 0.27 - so the
//           cushions still end at the hole. The hole now bites
//           0.06 into the cloth past the nose, as drawn on the
//           design board. Physics is untouched: the capture
//           sensor stays at pocketPositions() with
//           TABLE.POCKET_RADIUS, and PocketController carries a
//           caught ball to this centre before it drops.
//
// Both are larger than the WPA openings (corner 4.5 in, side 5 in,
// at 1 in = 0.096 on this 50 in wide bed). On purpose: at true size
// a phone draws a pocket as a 26 px dot, and the design draws a
// hole you can aim at.
const ARENA_UNIT = TABLE.PLAY_WIDTH / 264;

export const VISUAL_POCKET = Object.freeze({
    UNIT: ARENA_UNIT,
    // 31 Dec: the corner holes were drawn about 25% wider than the
    // middle ones, although the corner is the tighter pocket. Drawing
    // only: POCKET_MOUTH, the cushion ends and the sensors are the same.
    CORNER_OFFSET: 0.091,
    CORNER_RADIUS: 0.30,
    CORNER_RIM: 0.30 + 1.5 * ARENA_UNIT,
    SIDE_OFFSET: 0.21,
    SIDE_RADIUS_X: 0.27,
    SIDE_RADIUS_Z: 0.27,
    SIDE_RIM_X: 0.27 + 1.5 * ARENA_UNIT,
    SIDE_RIM_Z: 0.27 + 1.5 * ARENA_UNIT
});

/**
 * Centre and size of every visible pocket, in pocketPositions()
 * order. rx / rz are the black hole's radii (equal at a corner),
 * rimX / rimZ the brown rim's. `radius` is rx, for callers that
 * only need a circle.
 */
export function visualPocketCircles() {

    return pocketPositions().map((position) => {

        const corner = isCornerPocket(position);
        const sx = Math.sign(position.x);
        const sz = Math.sign(position.z);

        if (corner) {
            const offset = VISUAL_POCKET.CORNER_OFFSET;
            return {
                x: position.x + sx * offset,
                z: position.z + sz * offset,
                rx: VISUAL_POCKET.CORNER_RADIUS,
                rz: VISUAL_POCKET.CORNER_RADIUS,
                rimX: VISUAL_POCKET.CORNER_RIM,
                rimZ: VISUAL_POCKET.CORNER_RIM,
                radius: VISUAL_POCKET.CORNER_RADIUS,
                corner
            };
        }

        return {
            x: position.x + sx * VISUAL_POCKET.SIDE_OFFSET,
            z: position.z,
            rx: VISUAL_POCKET.SIDE_RADIUS_X,
            rz: VISUAL_POCKET.SIDE_RADIUS_Z,
            rimX: VISUAL_POCKET.SIDE_RIM_X,
            rimZ: VISUAL_POCKET.SIDE_RIM_Z,
            radius: VISUAL_POCKET.SIDE_RADIUS_X,
            corner
        };

    });

}

/**
 * The six cushion runs, as centre + full size in world units.
 *
 * Four along the long rails (corner mouth -> side mouth, twice a
 * side) and one along each short rail (corner mouth to corner
 * mouth). The gaps between them ARE the pocket mouths.
 *
 * ---- why this is exported ----
 * This was PoolTable._railSegments(), private to the renderer,
 * while PhysicsWorld3D built four unbroken walls of its own from
 * raw TABLE numbers. The table you could see had six openings;
 * the table you played on had none, and a ball rolling along a
 * long rail was held by that phantom wall close enough to a side
 * pocket to be swallowed by its sensor.
 *
 * Both consumers now read this one function, so the mouths the
 * player sees and the mouths the ball can enter cannot drift
 * apart. The renderer's segments are unchanged - it delegates
 * here and the numbers are identical.
 *
 * Fields are named for the renderer's existing use (sizeX/sizeZ
 * are FULL extents); physics halves them for Rapier.
 */
export function cushionSegments() {

    const halfWidth = TABLE.PLAY_WIDTH / 2;
    const halfLength = TABLE.PLAY_LENGTH / 2;

    const mouth = TABLE_VISUAL.POCKET_MOUTH;
    const sideMouth = mouth * TABLE_VISUAL.SIDE_POCKET_EXTRA;

    // Long rails run corner -> side pocket, twice per side.
    const longSpan = halfLength - mouth - sideMouth;

    const longCentre = sideMouth + longSpan / 2;

    const shortSpan = TABLE.PLAY_WIDTH - mouth * 2;

    const railThickness = TABLE.RAIL_WIDTH;

    const segments = [];

    for (const sx of [-1, 1]) {

        for (const sz of [-1, 1]) {

            segments.push({
                sizeX: railThickness,
                sizeZ: longSpan,
                x: sx * (halfWidth + railThickness / 2),
                z: sz * longCentre,
                axis: "x",
                sign: sx
            });

        }

    }

    for (const sz of [-1, 1]) {

        segments.push({
            sizeX: shortSpan,
            sizeZ: railThickness,
            x: 0,
            z: sz * (halfLength + railThickness / 2),
            axis: "z",
            sign: sz
        });

    }

    return segments;

}

/**
 * Angle of the mitre, measured from the rail direction.
 *
 * 45 degrees is the classic corner mitre and the value the
 * original facings were built with; CP16a preserved it rather
 * than retuning it, since nothing in the source suggested another
 * intent. Named and exported so the geometry tests can assert the
 * angle they measure is the angle that was asked for.
 */
export const FACING_MITRE = Math.PI / 4;

/**
 * The side pockets' jaw, from the rail direction (2026-12-07).
 *
 * The rule books give a pocket's cut as the angle between the
 * cushion's nose and its facing: 142 degrees at a corner, 104 (WPA;
 * BCA 103 +-2) at a side. Measured from the rail instead - the
 * convention FACING_MITRE uses - that is 38 and 76 degrees. The
 * corners keep the classic 45 here; the side pockets, which had
 * the corners' 45 too, now cut at 76: almost square into the
 * rail, closing by 14 degrees. A side pocket then takes a ball
 * sent into it and turns away one that comes in too shallow along
 * the rail, as a real one does. Measured at 8 u/s, the band of
 * aim that drops, in ball widths:
 *
 *     from the rail   90 deg   45 deg   30 deg   20 deg   15 deg
 *     before            2.09     1.65     1.28     0.81     0.37
 *     now               1.65     1.35     1.02     0.37     0
 */
export const SIDE_FACING_MITRE = (76 * Math.PI) / 180;

/**
 * The twelve mitred cushion ends, two per pocket.
 *
 * ---- THE CONTACT PLANE, STATED ONCE ----
 *
 * Each facing is defined by its NOSE EDGE: the line a ball would
 * touch. It starts at `anchor` - the exact point where the
 * straight cushion stops, on the nose plane, taken from
 * cushionSegments() - and runs `length` along `noseDir`.
 *
 *     noseDir = normalise(towardPocket + outward)
 *
 * which is the 45 degree mitre: half a step toward the mouth,
 * half a step back into the rail. The rubber body then extends
 * from that edge in `outward` only, so no part of a facing can
 * reach the playing area. The plane through the nose edge, normal
 * (towardPocket - outward)/sqrt(2), is the surface CP16b will
 * model in physics.
 *
 * ---- WHAT THIS REPLACED, AND WHY ----
 *
 * The old construction anchored each facing, yawed it by
 * +/-MITRE, and then displaced the whole piece along the rail's
 * outward normal by
 *
 *     swing = Math.abs(Math.sin(mitre)) * length
 *
 * to undo the swing of the far tip. But the tip displacement it
 * was correcting is length * sin(mitre) - SIGNED. Taking the
 * absolute value made the correction cancel the error for one
 * mitre sign and double it for the other, so at every pocket one
 * facing landed on the nose plane and its partner ended up
 * 0.15556u further back, buried in the rail and never reaching
 * the cushion face at all. Measured before this change: six
 * facings with min|x| = 2.3994, six with min|x| = 2.5550.
 *
 * The sign was the symptom. The cause was that the mitre was
 * applied without deciding which way the nose edge should run, so
 * half the facings angled AWAY from their pocket and the swing
 * term was patching over that. Deriving noseDir from the pocket
 * direction removes both: no correction term is needed, because
 * nothing is ever displaced.
 *
 * A second, quieter error went with it. Side-pocket facings were
 * anchored at POCKET_MOUTH while the straight side cushions stop
 * at POCKET_MOUTH * SIDE_POCKET_EXTRA - a 0.05005u gap between
 * the rubber and its own facing. Anchors now come from
 * cushionSegments(), so they cannot disagree.
 *
 * Mouth widths are untouched: the nose edge starts where the
 * cushion already stopped and moves away from the cloth, so the
 * opening a ball sees is unchanged.
 */
export function cushionFacings() {

    const halfWidth = TABLE.PLAY_WIDTH / 2;
    const halfLength = TABLE.PLAY_LENGTH / 2;

    const mouth = TABLE_VISUAL.POCKET_MOUTH;
    const sideMouth = mouth * TABLE_VISUAL.SIDE_POCKET_EXTRA;

    const cornerLength = Math.max(
        0.08,
        mouth - TABLE_VISUAL.POCKET_MOUTH_RADIUS
    );

    // A side jaw runs from the nose back to the cushion's back
    // line and no further: that is where the side hole begins
    // (see SIDE_POCKET_EXTRA).
    const sideLength =
        TABLE_VISUAL.CUSHION_DEPTH / Math.sin(SIDE_FACING_MITRE);

    const out = [];

    pocketPositions().forEach((pocket, index) => {

        const corner = isCornerPocket(pocket);

        const sx = Math.sign(pocket.x);
        const sz = Math.sign(pocket.z);

        const mitre = corner ? FACING_MITRE : SIDE_FACING_MITRE;
        const length = corner ? cornerLength : sideLength;

        /**
         * @param {object} anchor - where the straight cushion ends
         * @param {object} outward - that rail's outward normal
         * @param {object} toward - along the rail, toward the mouth
         */
        const add = (anchor, outward, toward, tag) => {

            // The mitre, measured from the rail direction. At 45
            // this is (toward + outward)/sqrt(2); it is written
            // out in full so the angle is a stated quantity
            // rather than an emergent property of an addition.
            const noseDir = {
                x: toward.x * Math.cos(mitre) +
                    outward.x * Math.sin(mitre),
                z: toward.z * Math.cos(mitre) +
                    outward.z * Math.sin(mitre)
            };

            // ExtrudeGeometry runs along local +z and the profile
            // body occupies local +x. A yaw of `a` sends local +z
            // to (sin a, cos a) and local +x to (cos a, -sin a).
            let yaw = Math.atan2(noseDir.x, noseDir.z);

            let body = {
                x: Math.cos(yaw),
                z: -Math.sin(yaw)
            };

            let position = { x: anchor.x, z: anchor.z };

            // If that orientation would drive the rubber into the
            // cloth, extrude the other way along the same nose
            // edge instead: same line, same mitre, body flipped
            // outward. Turning the piece round is what keeps the
            // two facings of a pocket true mirrors of each other.
            if (body.x * outward.x + body.z * outward.z < 0) {

                yaw += Math.PI;

                body = {
                    x: Math.cos(yaw),
                    z: -Math.sin(yaw)
                };

                position = {
                    x: anchor.x + length * noseDir.x,
                    z: anchor.z + length * noseDir.z
                };

            }

            out.push({
                pocket: index,
                corner,
                tag,
                anchor,
                outward,
                toward,
                // The mitre this facing is cut at, from the rail.
                mitre,
                noseDir,
                noseEnd: {
                    x: anchor.x + length * noseDir.x,
                    z: anchor.z + length * noseDir.z
                },
                body,
                length,
                yaw,
                position
            });

        };

        if (corner) {

            // Long rail runs in along Z, short rail in along X.
            add(
                { x: sx * halfWidth, z: sz * (halfLength - mouth) },
                { x: sx, z: 0 },
                { x: 0, z: sz },
                "long"
            );

            add(
                { x: sx * (halfWidth - mouth), z: sz * halfLength },
                { x: 0, z: sz },
                { x: sx, z: 0 },
                "short"
            );

            return;

        }

        // Side pocket: two facings on the same long rail, mitred
        // toward each other.
        for (const dir of [-1, 1]) {

            add(
                { x: sx * halfWidth, z: dir * sideMouth },
                { x: sx, z: 0 },
                { x: 0, z: -dir },
                dir > 0 ? "+z" : "-z"
            );

        }

    });

    return out;

}

/**
 * The opening each pocket presents to the cloth, derived from the
 * cushion set-backs above rather than stated independently.
 *
 * For each pocket:
 *   normal     outward unit vector, away from the playing area
 *   halfWidth  half the opening, measured ALONG the jaw line
 *   jawOffset  signed distance from the pocket point to the jaw
 *              line, along `normal`
 *
 * A side pocket sits on the cushion face, so its jaw line passes
 * through the pocket point and jawOffset is 0. A corner pocket's
 * two cushions stop `mouth` short along each rail, so the line
 * joining those tips lies mouth/sqrt(2) INSIDE the corner point -
 * a negative offset.
 *
 * This is what a sensor should represent: a ball is pocketed when
 * its centre crosses the jaws, not when its surface brushes a
 * cushion face.
 */
export function pocketMouths() {

    const mouth = TABLE_VISUAL.POCKET_MOUTH;
    const sideMouth = mouth * TABLE_VISUAL.SIDE_POCKET_EXTRA;

    // Half the corner opening, and equally the distance the jaw
    // line sits inside the corner point: both are the leg of the
    // same right isosceles triangle with hypotenuse mouth*sqrt(2).
    const cornerHalf = mouth / Math.SQRT2;

    return pocketPositions().map((position) => {

        const corner = isCornerPocket(position);

        const sx = Math.sign(position.x);
        const sz = Math.sign(position.z);

        if (!corner) {

            return {
                x: position.x,
                z: position.z,
                corner: false,
                normal: { x: sx, z: 0 },
                halfWidth: sideMouth,
                jawOffset: 0
            };

        }

        return {
            x: position.x,
            z: position.z,
            corner: true,
            normal: {
                x: sx / Math.SQRT2,
                z: sz / Math.SQRT2
            },
            halfWidth: cornerHalf,
            jawOffset: -cornerHalf
        };

    });

}

/**
 * A rounded rectangle centred on the origin, traced into a
 * THREE.Shape or THREE.Path (counter-clockwise).
 */
function traceRoundedRect(target, halfX, halfZ, radius) {

    const r = Math.min(radius, halfX, halfZ);

    target.moveTo(-halfX + r, -halfZ);
    target.lineTo(halfX - r, -halfZ);
    target.absarc(halfX - r, -halfZ + r, r, -Math.PI / 2, 0, false);
    target.lineTo(halfX, halfZ - r);
    target.absarc(halfX - r, halfZ - r, r, 0, Math.PI / 2, false);
    target.lineTo(-halfX + r, halfZ);
    target.absarc(-halfX + r, halfZ - r, r, Math.PI / 2, Math.PI, false);
    target.lineTo(-halfX, -halfZ + r);
    target.absarc(-halfX + r, -halfZ + r, r, Math.PI, Math.PI * 1.5, false);

    return target;

}

/**
 * Where the line origin + t * dir is inside the ellipse
 * (x, z, ex, ez): [t0, t1], or null if it misses.
 */
function lineEllipseSpan(ox, oz, dx, dz, x, z, ex, ez) {

    const px = (ox - x) / ex;
    const pz = (oz - z) / ez;
    const qx = dx / ex;
    const qz = dz / ez;
    const A = qx * qx + qz * qz;
    const B = 2 * (px * qx + pz * qz);
    const C = px * px + pz * pz - 1;
    const disc = B * B - 4 * A * C;

    if (A === 0 || disc <= 0) {
        return null;
    }

    const root = Math.sqrt(disc);

    return [(-B - root) / (2 * A), (-B + root) / (2 * A)];

}

/**
 * The flat outlines of a rectangular band (outer edge at
 * halfX / halfZ, `width` deep, mitred corners) with every
 * ellipse in `cuts` removed: one THREE.Shape per surviving
 * piece. Each piece ends on the cut's own curve, so a band stops
 * on the pocket's rim rather than on a square end.
 *
 * ---- 31 Dec 2026: WHERE A BAND IS CUT ----
 * The band's two edges used to be cut each on its own and then
 * paired up by number. Where only one of them met a pocket the
 * numbers slipped, and the piece ran straight over the hole: a
 * strip across all six pockets in thirteen venues. Now the band is
 * followed on several lines across its width, from one pocket to
 * the next.
 */
function bandShapesWithCuts(halfX, halfZ, width, cuts) {

    const shapes = [];
    const LINES = 5;

    // Each side of the table: which way it runs, and which way is
    // out. A line `depth` in from the band's outer edge ends on the
    // mitre at both ends.
    const sides = [
        { d: [1, 0], out: [0, -1], far: halfZ, half: halfX },
        { d: [0, 1], out: [1, 0], far: halfX, half: halfZ },
        { d: [-1, 0], out: [0, 1], far: halfZ, half: halfX },
        { d: [0, -1], out: [-1, 0], far: halfX, half: halfZ }
    ];

    for (const { d, out, far, half } of sides) {

        const lines = Array.from({ length: LINES }, (_, k) => {
            const depth = width * k / (LINES - 1);
            return {
                o: [out[0] * (far - depth), out[1] * (far - depth)],
                end: half - depth
            };
        });

        // The cuts that reach into this side of the band, in order,
        // and where each line enters and leaves them.
        const met = cuts.map((c) => ({
            middle: c.x * d[0] + c.z * d[1],
            spans: lines.map(({ o, end }) => {
                const span = lineEllipseSpan(
                    o[0], o[1], d[0], d[1], c.x, c.z, c.ex, c.ez);
                return span && span[1] > -end && span[0] < end
                    ? span : null;
            })
        })).filter((c) => c.spans.some(Boolean))
            .sort((p, q) => p.middle - q.middle);

        for (let k = 0; k <= met.length; k += 1) {

            const before = met[k - 1];
            const after = met[k];
            const from = lines.map(({ end }, i) => (!before
                ? -end
                : before.spans[i] ? before.spans[i][1] : before.middle));
            const to = lines.map(({ end }, i) => (!after
                ? end
                : after.spans[i] ? after.spans[i][0] : after.middle));

            // Nothing left, or a scrap between a corner pocket and
            // the table's corner, under the metal.
            if (Math.max(...to.map((t, i) => t - from[i])) < width * 3) {
                continue;
            }

            const at = (i, t) => new THREE.Vector2(
                lines[i].o[0] + d[0] * t, lines[i].o[1] + d[1] * t);

            shapes.push(new THREE.Shape([
                ...from.map((t, i) => at(i, Math.min(t, to[i]))),
                ...to.map((t, i) => at(i, Math.max(t, from[i]))).reverse()
            ]));

        }

    }

    return shapes;

}

export default class PoolTable {

    /**
     * @param {object} [options]
     * @param {string} [options.cloth] - key from CLOTH_COLORS.
     * @param {boolean} [options.cueRack] - decorative rack beside
     *   the table. Purely visual, never touches physics.
     */
    constructor(options = {}) {

        const {
            cloth = DEFAULT_CLOTH,
            cueRack = true
        } = options;

        this.group = new THREE.Group();
        this.group.name = "PoolTable";

        this.materials = getTableMaterials(cloth);

        // Geometries are owned here so dispose() can free them.
        // Materials are shared and released separately.
        this._geometries = [];

        this._buildLegs();
        this._buildCabinet();
        this._buildCloth();
        this._buildRails();
        this._buildCushions();
        this._buildPockets();
        this._buildSights();
        this._buildOrnaments();
        this._buildSpots();
        this._buildArenaSkin();

        if (cueRack) {
            this._buildCueRack();
        }

    }

    _geo(geometry) {

        this._geometries.push(geometry);

        return geometry;

    }

    _add(mesh, name, cast = true, receive = true) {

        mesh.name = name;
        mesh.castShadow = cast;
        mesh.receiveShadow = receive;

        this.group.add(mesh);

        return mesh;

    }

    _dims() {

        const halfWidth = TABLE.PLAY_WIDTH / 2;
        const halfLength = TABLE.PLAY_LENGTH / 2;

        const railOuterX = halfWidth + TABLE.RAIL_WIDTH;
        const railOuterZ = halfLength + TABLE.RAIL_WIDTH;

        return {
            halfWidth,
            halfLength,
            railOuterX,
            railOuterZ,
            // Where the rubber ends and the timber top begins.
            cushionBackX: halfWidth + TABLE_VISUAL.CUSHION_DEPTH,
            cushionBackZ: halfLength + TABLE_VISUAL.CUSHION_DEPTH,
            // The table's outer edge seen from above (ARENA): the
            // timber top runs to here, rounded at the corners.
            frameX: railOuterX + TABLE_VISUAL.FRAME_WIDTH,
            frameZ: railOuterZ + TABLE_VISUAL.FRAME_WIDTH,
            cabinetX:
                railOuterX +
                TABLE_VISUAL.FRAME_WIDTH +
                TABLE_VISUAL.CABINET_OVERHANG,
            cabinetZ:
                railOuterZ +
                TABLE_VISUAL.FRAME_WIDTH +
                TABLE_VISUAL.CABINET_OVERHANG
        };

    }

    /**
     * Box with chamfered vertical edges. Sharp 90-degree edges
     * are the main reason untextured primitives read as computer
     * generated - a chamfer catches a highlight and the eye
     * accepts the object as real.
     */
    _bevelledBox(width, height, depth, bevel = TABLE_VISUAL.BEVEL) {

        const shape = new THREE.Shape();

        const w = width / 2 - bevel;
        const h = depth / 2 - bevel;

        shape.moveTo(-w, -depth / 2);
        shape.lineTo(w, -depth / 2);
        shape.quadraticCurveTo(
            width / 2, -depth / 2, width / 2, -h
        );
        shape.lineTo(width / 2, h);
        shape.quadraticCurveTo(
            width / 2, depth / 2, w, depth / 2
        );
        shape.lineTo(-w, depth / 2);
        shape.quadraticCurveTo(
            -width / 2, depth / 2, -width / 2, h
        );
        shape.lineTo(-width / 2, -h);
        shape.quadraticCurveTo(
            -width / 2, -depth / 2, -w, -depth / 2
        );

        const geometry = new THREE.ExtrudeGeometry(shape, {
            depth: height,
            bevelEnabled: true,
            bevelThickness: bevel,
            bevelSize: bevel,
            bevelSegments: SEG.bevel,
            curveSegments: 3
        });

        geometry.rotateX(-Math.PI / 2);

        // ExtrudeGeometry runs the extrusion from 0 to `height`.
        // After standing it up, that spans world Y 0..height, so
        // it must come DOWN by half a height to be centred on
        // its own origin - every caller positions these boxes by
        // their centre.
        //
        // This was +height/2, which pushed every bevelled box up
        // by a full height. The cabinet ended up spanning
        // y -0.35..+0.65: a solid wooden slab covering the cloth,
        // the balls and the rails. That was the "wooden board"
        // with no visible table.
        geometry.translate(0, -height / 2, 0);

        return geometry;

    }

    // --------------------------------------------------------
    // Legs
    // --------------------------------------------------------
    //
    // Turned via LatheGeometry rather than a cylinder, so they
    // read as furniture: foot collar, lower bulb, waist ring and
    // capital where the leg meets the cabinet.

    _buildLegs() {

        const d = this._dims();

        const height = TABLE_VISUAL.LEG_HEIGHT;

        const geometry = this._geo(
            new THREE.LatheGeometry(
                createLegProfile(
                    height,
                    TABLE_VISUAL.LEG_RADIUS
                ),
                SEG.lathe
            )
        );

        const footGeometry = this._geo(
            new THREE.CylinderGeometry(
                TABLE_VISUAL.LEG_RADIUS * 0.42,
                TABLE_VISUAL.LEG_RADIUS * 0.50,
                0.07,
                SEG.lathe
            )
        );

        const cabinetBottom =
            -TABLE.CLOTH_THICKNESS - TABLE.BASE_HEIGHT;

        const inset = TABLE_VISUAL.LEG_INSET;

        for (const sx of [-1, 1]) {

            for (const sz of [-1, 1]) {

                const x = sx * (d.cabinetX - inset);
                const z = sz * (d.cabinetZ - inset);

                const leg = new THREE.Mesh(
                    geometry,
                    this.materials.cabinetWood
                );

                leg.position.set(
                    x,
                    cabinetBottom - height,
                    z
                );

                this._add(leg, "Leg");

                const foot = new THREE.Mesh(
                    footGeometry,
                    this.materials.silverDark
                );

                foot.position.set(
                    x,
                    cabinetBottom - height - 0.03,
                    z
                );

                this._add(foot, "LegFoot");

            }

        }

    }

    // --------------------------------------------------------
    // Cabinet
    // --------------------------------------------------------

    _buildCabinet() {

        const d = this._dims();

        const body = new THREE.Mesh(
            this._geo(
                this._bevelledBox(
                    d.cabinetX * 2,
                    TABLE.BASE_HEIGHT,
                    d.cabinetZ * 2,
                    0.05
                )
            ),
            this.materials.cabinetWood
        );

        body.position.y =
            -TABLE.CLOTH_THICKNESS -
            TABLE.BASE_HEIGHT / 2;

        this._add(body, "Cabinet");

        // Apron: recessed band, so the cabinet does not read as
        // one solid block.
        const apronHeight = TABLE.BASE_HEIGHT * 0.30;

        const apron = new THREE.Mesh(
            this._geo(
                new THREE.BoxGeometry(
                    d.cabinetX * 2 + 0.05,
                    apronHeight,
                    d.cabinetZ * 2 + 0.05
                )
            ),
            this.materials.frameWood
        );

        apron.position.y =
            -TABLE.CLOTH_THICKNESS -
            TABLE.BASE_HEIGHT +
            apronHeight / 2;

        this._add(apron, "Apron");

        // Recessed panels along the apron faces, a furniture
        // detail that catches a shadow line.
        const panelGeometry = this._geo(
            new THREE.BoxGeometry(
                1.5,
                apronHeight * 0.5,
                0.03
            )
        );

        for (const sz of [-1, 1]) {

            // Spaced from the cabinet's own width (ARENA: the cabinet
            // now tucks under the rail, and panels at a fixed +-2.4
            // stuck out past its sides - and past the table's edge,
            // where they showed from above as two dark slivers).
            const spread = d.cabinetX - 0.95;

            for (const offset of [-spread, 0, spread]) {

                const panel = new THREE.Mesh(
                    panelGeometry,
                    this.materials.insertWood
                );

                panel.position.set(
                    offset,
                    -TABLE.CLOTH_THICKNESS -
                    TABLE.BASE_HEIGHT +
                    apronHeight / 2,
                    sz * (d.cabinetZ + 0.03)
                );

                this._add(panel, "ApronPanel");

            }

        }

    }

    // --------------------------------------------------------
    // Cloth
    // --------------------------------------------------------
    //
    // Extruded from a Shape with six circular holes, so pockets
    // are genuine openings rather than dark discs laid on top.

    _buildCloth() {

        // ARENA (2026-12): the bed runs under the whole timber top,
        // nearly to the table's edge, with rounded corners that stay
        // inside the rail's - the side holes reach 2.94 out and must
        // sit wholly inside the cloth to triangulate. Every hole is
        // the VISIBLE pocket's black opening (VISUAL_POCKET).
        const d = this._dims();
        const shape = traceRoundedRect(
            new THREE.Shape(),
            d.frameX - 0.03,
            d.frameZ - 0.03,
            TABLE_VISUAL.OUTER_CORNER_RADIUS - 0.03
        );

        for (const pocket of visualPocketCircles()) {

            const hole = new THREE.Path();

            hole.absellipse(
                pocket.x,
                pocket.z,
                pocket.rx,
                pocket.rz,
                0,
                Math.PI * 2,
                true
            );

            shape.holes.push(hole);

        }

        const geometry = this._geo(
            new THREE.ExtrudeGeometry(shape, {
                depth: TABLE.CLOTH_THICKNESS,
                bevelEnabled: false,
                curveSegments: SEG.pocketRadial
            })
        );

        geometry.rotateX(Math.PI / 2);

        // ---- TWO MATERIALS, NOT ONE ----
        //
        // ExtrudeGeometry emits exactly two material groups:
        //
        //   group 0 - the caps: the playing surface and underside
        //   group 1 - EVERY side wall, which means the outer
        //             perimeter AND the inner wall of all six
        //             pocket holes
        //
        // With a single material, group 1 rendered as green cloth,
        // so each pocket contained a CLOTH_THICKNESS-deep green
        // cylinder. From the top-down camera the whole 0.3 of it
        // is visible on the far side of every pocket - the camera
        // sits 10.1 above the centre, so corner pockets are seen
        // at 28 degrees from vertical and 2r/tan(28) = 0.52 of
        // depth is exposed. That green ring was the bug.
        //
        // Assigning pocketVoid to group 1 makes the hole walls
        // black. It does not depend on occlusion or on any viewing
        // angle - the surface that was green simply is not green
        // any more.
        //
        // Group 1 also covers the cloth's outer perimeter, which
        // is darkened too. That is invisible: the cloth stops
        // 0.03 inside the timber top's edge, so the perimeter is
        // entirely underneath the rail. Splitting the group to
        // spare an edge nobody can see would be complexity for
        // nothing.
        const cloth = new THREE.Mesh(
            geometry,
            [
                this.materials.cloth,
                this.materials.pocketVoid
            ]
        );

        // Cloth never casts - it is the floor.
        this._add(cloth, "Cloth", false, true);

    }

    // --------------------------------------------------------
    // Rails
    // --------------------------------------------------------
    //
    // Segmented rather than four continuous bars: real rails
    // stop either side of every pocket, and those gaps are what
    // make the mouths read as openings.

    /**
     * Moved out to the exported cushionSegments() so the physics
     * cushions are built from the same numbers. The values are
     * unchanged - this is a delegation, not a redesign.
     */
    _railSegments() {
        return cushionSegments();
    }

    /**
     * Inner boundary of the rail: the playing rectangle, but
     * detouring OUTWARD into the timber at each of the six
     * pockets so the mouths are cut from the rail's inner edge.
     *
     * Traversed counter-clockwise. Each pocket contributes an arc
     * that bulges away from the table centre - 270 degrees at a
     * corner, 180 at a side - and THREE.Path joins consecutive
     * arcs with straight rail edges automatically.
     */
    _innerRailPath() {

        // ---- ARENA (2026-12): THE TIMBER STARTS BEHIND THE RUBBER ----
        //
        // This edge used to be the play line itself (x = +-2.4), so
        // the timber filled the space the cushions occupy and buried
        // them: from above the rubber was never seen. The design
        // board draws a green cushion strip between cloth and wood,
        // so the timber now begins at the cushion's back face and
        // the cushions show.
        //
        // The walk is unchanged in shape - six arcs joined by
        // straight edges, counter-clockwise - but each arc is now
        // the pocket's brown RIM (VISUAL_POCKET), an ellipse at the
        // sides, entered and left where it crosses those edges.
        const d = this._dims();
        const a = d.cushionBackX;
        const b = d.cushionBackZ;
        const pockets = visualPocketCircles();
        const path = new THREE.Path();

        // Where a rim crosses x = u (upper: the larger z) or z = v
        // (right: the larger x).
        const onU = (c, u, upper) => {
            const k = (u - c.x) / c.rimX;
            const h = c.rimZ * Math.sqrt(Math.max(0, 1 - k * k));
            return { x: u, z: c.z + (upper ? h : -h) };
        };
        const onV = (c, v, right) => {
            const k = (v - c.z) / c.rimZ;
            const h = c.rimX * Math.sqrt(Math.max(0, 1 - k * k));
            return { x: c.x + (right ? h : -h), z: v };
        };
        // Parametric angle of a point on a rim ellipse.
        const angle = (c, p) => Math.atan2(
            (p.z - c.z) / c.rimZ, (p.x - c.x) / c.rimX);

        // In pocketPositions() order: (-a,-b) (a,-b) (-a,0) (a,0)
        // (-a,b) (a,b). The walk below is counter-clockwise:
        // (-a,-b) -> (a,-b) -> (a,0) -> (a,b) -> (-a,b) -> (-a,0).
        const [c0, c1, sL, sR, c4, c5] = pockets;
        const walk = [
            [c0, onU(c0, -a, true), onV(c0, -b, true)],
            [c1, onV(c1, -b, false), onU(c1, a, true)],
            [sR, onU(sR, a, false), onU(sR, a, true)],
            [c5, onU(c5, a, false), onV(c5, b, false)],
            [c4, onV(c4, b, true), onU(c4, -a, false)],
            [sL, onU(sL, -a, true), onU(sL, -a, false)]
        ];

        walk.forEach(([c, from, to], i) => {
            const start = angle(c, from);
            let end = angle(c, to);
            while (end <= start) {
                end += Math.PI * 2;
            }
            if (i === 0) {
                path.moveTo(from.x, from.z);
            }
            path.absellipse(c.x, c.z, c.rimX, c.rimZ, start, end, false);
        });

        path.closePath();

        return path;

    }

    /**
     * The pocket openings in the timber, as ellipses (x, z, ex, ez):
     * each pocket's rim. The leather liner (PocketLiner) fills the
     * opening from the rim in to the black hole.
     */
    _railCuts() {

        return visualPocketCircles().map((c) => ({
            x: c.x, z: c.z, ex: c.rimX, ez: c.rimZ
        }));

    }

    /**
     * ONE continuous wooden perimeter with six openings cut into
     * it - not six bars with gaps between them.
     *
     * The previous build used six independent rectangular
     * segments separated by 0.465-wide gaps at each pocket. The
     * cloth runs underneath the rail, so those gaps exposed green
     * rectangles at all six pockets and the table read as broken
     * lengths of timber rather than a frame.
     */
    _buildRails() {

        const d = this._dims();

        const height = TABLE.RAIL_HEIGHT;

        // Outer edge of the timber: the table's edge seen from
        // above, rounded like the design board's (ARENA). The
        // separate frame bars this used to sit inside are gone.
        const shape = traceRoundedRect(
            new THREE.Shape(),
            d.frameX,
            d.frameZ,
            TABLE_VISUAL.OUTER_CORNER_RADIUS
        );

        // Single hole: the playing area with pocket mouths.
        shape.holes.push(this._innerRailPath());

        const geometry = this._geo(
            new THREE.ExtrudeGeometry(shape, {
                depth: height,
                bevelEnabled: true,
                // CP324: the single source of the bevel. The
                // extrusion adds bevelThickness at BOTH ends, so
                // the timber really spans -RAIL_BEVEL to
                // RAIL_HEIGHT + RAIL_BEVEL, and
                // TABLE_VISUAL.RAIL_SURFACE_Y is derived from
                // this same value. Changing it here moves every
                // decoration with it, which is the point.
                bevelThickness: TABLE_VISUAL.RAIL_BEVEL,
                bevelSize: TABLE_VISUAL.RAIL_BEVEL,
                bevelSegments: 2,
                curveSegments: 28
            })
        );

        // 31 Dec: a venue's rail is painted as one picture of the
        // table seen from above. The bevels and the upright sides
        // read it at another place - the default for the sides of an
        // extrusion - so bits of the pattern showed along the
        // table's edge. Now every point reads what lies above it.
        const place = geometry.attributes.position;
        const picture = geometry.attributes.uv;
        for (let i = 0; i < place.count; i += 1) {
            picture.setXY(i, place.getX(i), place.getY(i));
        }

        // After standing the extrusion up it already spans world
        // Y from 0 to `height`, which is exactly where the rail
        // belongs - cloth surface up to rail top. No translate.
        // (Adding one here is what floated the rail to 0.30-0.66
        // on the first attempt.)
        geometry.rotateX(-Math.PI / 2);

        const rail = new THREE.Mesh(
            geometry,
            this.materials.railWood
        );

        this._add(rail, "Rail");

        this._buildRailInlay();

    }

    /**
     * Contrasting inlay band along the outer edge of the rail top,
     * in straight pieces between the brass.
     */
    _buildRailInlay() {

        const d = this._dims();

        const inset = TABLE_VISUAL.INSERT_WIDTH;

        // ARENA (2026-12): the band edges the table now, where the
        // design board draws its light outer line, which leaves the
        // middle of the timber to the sights. It is built in pieces
        // that stop short of the brass - the corner pieces' arms and
        // the plates behind the side pockets - instead of one ring.
        const ox = d.frameX - 0.03;
        const oz = d.frameZ - 0.03;
        const arm = 41 * VISUAL_POCKET.UNIT;
        const brass = [];

        for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {
                brass.push({ x: sx * d.frameX, z: sz * d.frameZ, ex: arm, ez: arm });
            }
            brass.push({
                x: sx * d.frameX, z: 0,
                // 31 Dec: 19 left a bare wedge of wood beside the round
                // plate. The band now runs on under it.
                ex: 16 * VISUAL_POCKET.UNIT, ez: 12 * VISUAL_POCKET.UNIT
            });
        }

        const pieces = bandShapesWithCuts(ox, oz, inset, brass);

        const geometry = this._geo(
            new THREE.ExtrudeGeometry(pieces, {
                depth: 0.012,
                bevelEnabled: false,
                curveSegments: 1
            })
        );

        // The grain runs along the rail. On the two short rails the
        // picture has to be turned for that.
        const at = geometry.attributes.position;
        const uv = geometry.attributes.uv;
        for (let i = 0; i < at.count; i += 1) {
            if (Math.abs(at.getY(i)) > oz - inset - 1e-4) {
                uv.setXY(i, uv.getY(i), uv.getX(i));
            }
        }

        geometry.rotateX(-Math.PI / 2);
        // CP324: the VISIBLE rail surface, not RAIL_HEIGHT. The
        // authored +0.002 is proud of the timber the player sees;
        // measured from RAIL_HEIGHT it was 16 mm inside it.
        geometry.translate(
            0, TABLE_VISUAL.RAIL_SURFACE_Y + 0.002, 0);

        const inlay = new THREE.Mesh(
            geometry,
            this.materials.insertWood
        );

        this._add(inlay, "RailInsert", false, true);

        this._buildRailAccent();

    }

    /**
     * A second, narrower accent line INBOARD of the inlay (CP270).
     *
     * ---- WHY A SEPARATE RING AND NOT A WIDER INLAY ----
     *
     * The premium references all share one trait: the rail is read
     * as LAYERS, not as a single band. Timber, then a dark line,
     * then metal, then the sights. One wide inlay cannot do that
     * however it is coloured, because the eye needs the edges.
     *
     * So this is a thin ring that sits between the inlay and the
     * cushion, and it is the venue's to switch on: off at venue 1,
     * dark at venue 2, brass from venue 3 up.
     *
     * ---- WHY IT IS SAFE ----
     *
     * It is built from the same _dims() as _buildRailInlay, so it
     * invents no second coordinate system. It sits ON TOP of the
     * rail, above the inlay, in pieces that stop on each pocket's
     * rim (ARENA: the pockets now reach across it). It touches no
     * collider: the cushion nose, the mouth radius and the facings
     * are all untouched, and the collider digest is asserted
     * unchanged.
     */
    _buildRailAccent() {

        const d = this._dims();

        // Inboard of the inlay by its own width, so the two read
        // as separate lines rather than one thick one.
        // ARENA (2026-12): where the design board draws its groove -
        // 16 units in from the table's edge, between the sights and
        // the cushion.
        const width = 2.25 * VISUAL_POCKET.UNIT;

        // 31 Dec: in the groove railLayout() keeps free, from 13 to
        // 16 units in, and clear of the sights. It lay 1.5 further
        // in, on the painted pattern.
        const ax = d.frameX - 13.75 * VISUAL_POCKET.UNIT;
        const az = d.frameZ - 13.75 * VISUAL_POCKET.UNIT;

        // ARENA (2026-12): in pieces, stopping on each pocket's rim.
        const pieces = bandShapesWithCuts(ax, az, width, this._railCuts());

        const geometry = this._geo(
            new THREE.ExtrudeGeometry(pieces, {
                depth: 0.008,
                bevelEnabled: false,
                curveSegments: 1
            })
        );

        geometry.rotateX(-Math.PI / 2);

        // 0.004 above the rail, so it clears the inlay's 0.002
        // rather than fighting it for the same depth value.
        // CP324: measured from the visible rail surface.
        geometry.translate(
            0, TABLE_VISUAL.RAIL_SURFACE_Y + 0.004, 0);

        const accent = new THREE.Mesh(
            geometry,
            this.materials.silverDark
        );

        // Hidden until a venue asks for it. A table with no
        // environment applied is the venue-1 table.
        accent.visible = false;

        this._add(accent, "RailAccent", false, true);

    }

    // --------------------------------------------------------
    // Cushions
    // --------------------------------------------------------
    //
    // Trapezoidal profile: the nose (ball contact edge) sits
    // exactly on the physics wall, and the body rakes away from
    // the cloth. Never rake toward the cloth - the visual would
    // overhang a wall the ball cannot pass.

    _cushionProfile() {

        const nose = TABLE_VISUAL.CUSHION_NOSE_HEIGHT;
        const depth = TABLE_VISUAL.CUSHION_DEPTH;
        const undercut = TABLE_VISUAL.CUSHION_UNDERCUT;

        const shape = new THREE.Shape();

        // Local space: x = 0 is the contact plane (the physics
        // wall), +x runs back into the rail, y is up.
        //
        // Approximates a K-66 cushion section:
        //
        //        depth
        //   +--------------+  <- top, under the rail
        //   |              |
        //   |             /
        //   |           /      <- face slopes down to the nose
        //   |         *        <- NOSE at x = 0, y = 0.137
        //   |        /
        //   +-------+          <- undercut, cloth passes beneath
        //
        // Only the nose vertex touches x = 0. Everything else is
        // behind it, so no part of the rubber can intrude past
        // the collider the ball actually bounces off.

        // Back face, bottom to top.
        shape.moveTo(depth, 0);
        shape.lineTo(depth, nose * 1.08);

        // Top face runs back toward the nose, slightly proud so
        // the rail casts a shadow line onto the rubber.
        shape.lineTo(undercut * 1.6, nose * 1.08);

        // Face: curves down and forward onto the nose. The slight
        // curve is what separates a cushion from a chamfered
        // block at a glance.
        shape.quadraticCurveTo(
            undercut * 0.35, nose * 1.04,
            0, nose
        );

        // Below the nose the rubber falls away to the undercut,
        // so the ball can only ever contact the nose itself.
        shape.quadraticCurveTo(
            undercut * 0.30, nose * 0.42,
            undercut, 0
        );

        shape.closePath();

        return shape;

    }

    _buildCushions() {

        const d = this._dims();

        const shape = this._cushionProfile();

        for (const seg of this._railSegments()) {

            const length =
                seg.axis === "x" ? seg.sizeZ : seg.sizeX;

            const geometry = this._geo(
                new THREE.ExtrudeGeometry(shape, {
                    depth: length,
                    bevelEnabled: true,
                    bevelThickness: CUSHION_BEVEL,
                    bevelSize: CUSHION_BEVEL,
                    bevelSegments: 1,
                    curveSegments: 3
                })
            );

            // Centre on its own length, and undo the bevel's
            // inward growth so the nose returns to the wall.
            geometry.translate(
                CUSHION_BEVEL,
                0,
                -length / 2
            );

            // The bevel also made both ends stick out past the
            // cut: a green point beside each middle pocket.
            const along = geometry.attributes.position;
            for (let i = 0; i < along.count; i += 1) {
                along.setZ(i, Math.max(
                    -length / 2, Math.min(length / 2, along.getZ(i))
                ));
            }

            const cushion = new THREE.Mesh(
                geometry,
                this.materials.cushion
            );

            // Dark seam where cushion meets cloth.
            const seamGeometry = this._geo(
                seg.axis === "x"
                    ? new THREE.BoxGeometry(
                        0.02, 0.02, length
                    )
                    : new THREE.BoxGeometry(
                        length, 0.02, 0.02
                    )
            );

            const seam = new THREE.Mesh(
                seamGeometry,
                this.materials.cushionShadow
            );

            if (seg.axis === "x") {

                cushion.rotation.y =
                    seg.sign > 0 ? 0 : Math.PI;

                cushion.position.set(
                    seg.sign * d.halfWidth,
                    0,
                    seg.z
                );

                seam.position.set(
                    seg.sign * (d.halfWidth - 0.008),
                    0.006,
                    seg.z
                );

            } else {

                cushion.rotation.y =
                    seg.sign > 0
                        ? -Math.PI / 2
                        : Math.PI / 2;

                cushion.position.set(
                    seg.x,
                    0,
                    seg.sign * d.halfLength
                );

                seam.position.set(
                    seg.x,
                    0.006,
                    seg.sign * (d.halfLength - 0.008)
                );

            }

            this._add(cushion, "Cushion");
            this._add(seam, "CushionSeam", false, true);

        }

        this._buildCushionFacings();

    }

    // --------------------------------------------------------
    // Cushion facings
    // --------------------------------------------------------
    //
    // The angled rubber ends that funnel into each pocket.
    //
    // Without these the cushions simply stopped square, leaving a
    // blunt end facing the opening and a flat gap either side of
    // every pocket. On a real table the rubber is mitred so the
    // two facings converge on the mouth, and that wedge shape is
    // most of what makes a pocket read as carved into the table
    // rather than punched through it.
    //
    // Built from the SAME cushion profile as the straight
    // sections, so the nose height and rake match exactly and the
    // facing cannot look like a different material.
    //
    // Purely visual: no collider is added. The ball is contained
    // by the existing Rapier walls, which are untouched.

    _buildCushionFacings() {

        const shape = this._cushionProfile();

        // One geometry per facing length - the corners' and the
        // side pockets' (2026-12-07: a side jaw is shorter, see
        // SIDE_FACING_MITRE). Lengths come from the definition
        // rather than being recomputed here.
        const byLength = new Map();

        const geometryFor = (length) => {

            const key = length.toFixed(9);

            if (!byLength.has(key)) {

                const geometry = this._geo(
                    new THREE.ExtrudeGeometry(shape, {
                        depth: length,
                        bevelEnabled: true,
                        bevelThickness: CUSHION_BEVEL,
                        bevelSize: CUSHION_BEVEL,
                        bevelSegments: 1,
                        curveSegments: 3
                    })
                );

                // Same bevel compensation as the straight cushions,
                // so the facing nose sits on the same plane.
                geometry.translate(CUSHION_BEVEL, 0, 0);

                byLength.set(key, geometry);

            }

            return byLength.get(key);

        };

        // Placement comes from cushionFacings(), which states the
        // nose edge of every facing explicitly. Nothing is
        // computed here, so the meshes and the definition the
        // tests assert against cannot drift apart.
        //
        // ---- ARENA (2026-12): TRIMMED AT THE CUSHION'S BACK ----
        //
        // A facing is the cushion's own section swung 45 degrees,
        // so its far corner reaches 0.28 behind the nose - a tenth
        // further back than the cushion it ends. That corner used
        // to be buried in the timber. The timber now opens round
        // each pocket, where it showed as a stray green wedge
        // inside the hole. Every vertex past the cushion's back
        // line is folded onto that line, so a cushion ends in one
        // clean diagonal from its nose to its back, the way the
        // design board draws it. The nose edge - the part a ball
        // can touch, and the only part the physics models - does
        // not move.
        const trimmed = new Map();

        for (const facing of cushionFacings()) {

            const cos = Math.cos(facing.yaw);
            const sin = Math.sin(facing.yaw);
            // `outward` in the facing's own space (inverse yaw).
            const ox = facing.outward.x * cos - facing.outward.z * sin;
            const oz = facing.outward.x * sin + facing.outward.z * cos;
            // How far `position` already sits behind the nose.
            const start =
                (facing.position.x - facing.anchor.x) * facing.outward.x +
                (facing.position.z - facing.anchor.z) * facing.outward.z;
            const limit = TABLE_VISUAL.CUSHION_DEPTH - start;
            const key = [ox, oz, limit, facing.length]
                .map((v) => v.toFixed(6)).join("|");

            if (!trimmed.has(key)) {

                const copy = this._geo(geometryFor(facing.length).clone());
                const position = copy.attributes.position;

                for (let i = 0; i < position.count; i += 1) {
                    const over =
                        position.getX(i) * ox +
                        position.getZ(i) * oz - limit;
                    if (over > 0) {
                        position.setX(i, position.getX(i) - over * ox);
                        position.setZ(i, position.getZ(i) - over * oz);
                    }
                }

                position.needsUpdate = true;
                copy.computeVertexNormals();
                trimmed.set(key, copy);

            }

            this._addFacing(trimmed.get(key), facing);

        }

    }

    /**
     * Places one mitred cushion end.
     *
     * No swing correction and no arithmetic: cushionFacings() has
     * already resolved the nose edge, the yaw and which end of
     * that edge the extrusion starts from. The old version
     * computed a displacement here from an unsigned sine, which is
     * what left half the facings buried in the rail.
     *
     * @param {THREE.BufferGeometry} geometry
     * @param {object} facing - one entry from cushionFacings()
     */
    _addFacing(geometry, facing) {

        const mesh = new THREE.Mesh(
            geometry,
            this.materials.cushion
        );

        mesh.position.set(facing.position.x, 0, facing.position.z);
        mesh.rotation.y = facing.yaw;

        this._add(mesh, "CushionFacing");

    }

    // --------------------------------------------------------
    // Pockets
    // --------------------------------------------------------
    //
    // Five parts each: a leather rim at cloth level, the same
    // leather standing as a liner where the pocket is cut into
    // timber, the black opening, and below it a tapered shaft and a
    // dark floor. Corner pockets are round; side pockets are an
    // ellipse, longer along the rail.

    _buildPockets() {

        // ---- ARENA (2026-12): THE DESIGN BOARD'S POCKETS ----
        //
        // Drawn the way GameplayPortrait draws them, in layers, on
        // the VISUAL_POCKET shapes:
        //
        //   PocketRim    the brown rim, a flat ring at cloth level
        //                round the black hole. This is the rim a
        //                player sees in the jaws, where balls pass.
        //   PocketLiner  the same rim standing up to the rail top
        //                wherever the pocket is cut into timber: the
        //                leather liner of a real pocket. From above
        //                it is the board's brown ring, lit like the
        //                rail; without it that ring lay at the
        //                bottom of a well and read as black. It
        //                stops at the cushions' back line, so it
        //                never stands where a ball can be.
        //   PocketHole   the black opening with the board's inner
        //                gradient and far-wall highlight, just
        //                below the cloth, unlit so it stays black
        //                under any venue's lamp. A dropping ball
        //                sinks into it and is gone.
        //   PocketShaft  the liner below, narrowing as it drops,
        //   PocketFloor  and its floor - seen only from the angled
        //                camera.
        //
        // Names and materials are the venue decor's (PocketRim on
        // pocketLeather, PocketShaft on pocketShaft), so the venue
        // ladder still reaches them. Each group sits on its visible
        // centre and is unit-sized, scaled per pocket.
        const shaftDepth = TABLE_VISUAL.POCKET_SHAFT_DEPTH;
        const segments = 64;

        const ring = (inner) => {
            const g = this._geo(new THREE.RingGeometry(inner, 1, segments));
            g.rotateX(-Math.PI / 2);
            return g;
        };
        const rimGeometry = {
            corner: ring(VISUAL_POCKET.CORNER_RADIUS / VISUAL_POCKET.CORNER_RIM),
            side: ring(
                (VISUAL_POCKET.SIDE_RADIUS_X / VISUAL_POCKET.SIDE_RIM_X +
                 VISUAL_POCKET.SIDE_RADIUS_Z / VISUAL_POCKET.SIDE_RIM_Z) / 2)
        };

        const holeGeometry = this._geo(new THREE.CircleGeometry(1, segments));
        holeGeometry.rotateX(-Math.PI / 2);

        const narrow = 0.55;
        const shaftGeometry = this._geo(new THREE.CylinderGeometry(
            1, narrow, shaftDepth, segments, 1, true));
        const floorGeometry = this._geo(new THREE.CircleGeometry(narrow, segments));
        floorGeometry.rotateX(-Math.PI / 2);

        this._pocketHoleMaterials = {};
        const holeMaterial = (kind) => {
            if (!this._pocketHoleMaterials[kind]) {
                const map = createPocketHoleTexture(kind);
                this._pocketHoleMaterials[kind] = new THREE.MeshBasicMaterial({
                    color: map ? 0xffffff : 0x050403,
                    map,
                    toneMapped: false
                });
            }
            return this._pocketHoleMaterials[kind];
        };

        for (const pocket of visualPocketCircles()) {

            const kind = pocket.corner ? "corner" : "side";
            const group = new THREE.Group();

            group.name = pocket.corner ? "CornerPocket" : "SidePocket";
            group.position.set(pocket.x, 0, pocket.z);

            const rim = new THREE.Mesh(rimGeometry[kind], this.materials.pocketLeather);
            rim.name = "PocketRim";
            rim.scale.set(pocket.rimX, 1, pocket.rimZ);
            // Above the cloth art overlay (0.0025), so its shade does not
            // fall on the leather.
            rim.position.y = 0.004;
            rim.receiveShadow = true;
            rim.raycast = () => {};
            group.add(rim);

            const liner = this._pocketLiner(pocket);

            if (liner) {
                group.add(liner);
            }

            // Turned so the texture's +x - toward the table - points
            // at the table's centre.
            const hole = new THREE.Mesh(holeGeometry, holeMaterial(kind));
            hole.name = "PocketHole";
            hole.scale.set(pocket.rx, 1, pocket.rz);
            hole.rotation.y = Math.atan2(pocket.z, -pocket.x);
            hole.position.y = -0.012;
            hole.raycast = () => {};
            group.add(hole);

            const shaft = new THREE.Mesh(shaftGeometry, this.materials.pocketShaft);
            shaft.name = "PocketShaft";
            shaft.scale.set(pocket.rx, 1, pocket.rz);
            shaft.position.y = -shaftDepth / 2 - 0.02;
            shaft.receiveShadow = true;
            group.add(shaft);

            const floor = new THREE.Mesh(floorGeometry, this.materials.pocketVoid);
            floor.name = "PocketFloor";
            floor.scale.set(pocket.rx, 1, pocket.rz);
            floor.position.y = -shaftDepth - 0.02;
            group.add(floor);

            this.group.add(group);

        }

    }

    /**
     * The part of a pocket's rim that stands in the timber: an
     * annular sector from the black hole out to the rim, cloth to
     * rail top, covering every direction in which the pocket lies
     * outside the cloth (beyond the cushions' back line). Local to
     * the pocket's centre.
     */
    _pocketLiner(pocket) {

        const d = this._dims();
        const outside = (x, z) =>
            Math.abs(x) > d.cushionBackX || Math.abs(z) > d.cushionBackZ;
        const at = (ex, ez, t) => ({
            x: pocket.x + ex * Math.cos(t),
            z: pocket.z + ez * Math.sin(t)
        });

        // The run of angles for which a point on the given ellipse
        // is outside the cloth, found by sampling and then bisected
        // so both ends land on the back line itself.
        const run = (ex, ez) => {

            const N = 720;
            const flag = (t) => {
                const p = at(ex, ez, t);
                return outside(p.x, p.z);
            };
            const edge = (t0, t1) => {
                const first = flag(t0);
                for (let i = 0; i < 30; i += 1) {
                    const mid = (t0 + t1) / 2;
                    if (flag(mid) === first) { t0 = mid; } else { t1 = mid; }
                }
                return (t0 + t1) / 2;
            };

            let start = null;
            let end = null;

            for (let i = 0; i < N; i += 1) {
                const t0 = (i / N) * Math.PI * 2;
                const t1 = ((i + 1) / N) * Math.PI * 2;
                if (!flag(t0) && flag(t1)) { start = edge(t0, t1); }
                if (flag(t0) && !flag(t1)) { end = edge(t0, t1); }
            }

            if (start === null || end === null) {
                return null;
            }

            while (end <= start) {
                end += Math.PI * 2;
            }

            return [start, end];

        };

        const outer = run(pocket.rimX, pocket.rimZ);
        const inner = run(pocket.rx, pocket.rz);

        if (!outer || !inner) {
            return null;
        }

        const steps = 48;
        const points = [];

        for (let i = 0; i <= steps; i += 1) {
            const t = outer[0] + ((outer[1] - outer[0]) * i) / steps;
            points.push(new THREE.Vector2(
                pocket.rimX * Math.cos(t), pocket.rimZ * Math.sin(t)));
        }

        for (let i = steps; i >= 0; i -= 1) {
            const t = inner[0] + ((inner[1] - inner[0]) * i) / steps;
            points.push(new THREE.Vector2(
                pocket.rx * Math.cos(t), pocket.rz * Math.sin(t)));
        }

        const height = TABLE_VISUAL.RAIL_SURFACE_Y + 0.002;
        const geometry = this._geo(new THREE.ExtrudeGeometry(
            new THREE.Shape(points),
            { depth: height, bevelEnabled: false, curveSegments: 1 }));

        // Shape y onto world +z; the extrusion then points down, so
        // lift it to stand on the cloth.
        geometry.rotateX(Math.PI / 2);
        geometry.translate(0, height, 0);

        const liner = new THREE.Mesh(geometry, this.materials.pocketLeather);

        liner.name = "PocketLiner";
        liner.receiveShadow = true;
        liner.raycast = () => {};

        return liner;

    }

    // --------------------------------------------------------
    // Diamond sights and studs
    // --------------------------------------------------------
    //
    // Standard layout: six per long rail (the seventh position
    // is the side pocket) and three per short rail. Studs sit
    // between them: diamond, stud, diamond, stud...
    //
    // Both use InstancedMesh - 18 diamonds and 24 studs as two
    // draw calls rather than 42.

    _sightPositions() {

        const d = this._dims();

        // ARENA (2026-12): 10 units in from the table's edge, where
        // the design board puts its diamonds - outside the groove,
        // inside the edge band.
        const railCentreX = d.frameX - 10 * VISUAL_POCKET.UNIT;
        const railCentreZ = d.frameZ - 10 * VISUAL_POCKET.UNIT;

        const eighth = TABLE.PLAY_LENGTH / 8;
        const quarter = TABLE.PLAY_WIDTH / 4;

        const diamonds = [];
        const studs = [];

        for (const sx of [-1, 1]) {

            for (let i = 1; i <= 3; i++) {

                diamonds.push([sx * railCentreX, i * eighth]);
                diamonds.push([sx * railCentreX, -i * eighth]);

            }

            // Studs at the half-way points between diamonds - but
            // not the one beside the side pocket, whose rim now
            // reaches that far along the rail (ARENA).
            for (let i = 1; i <= 2; i++) {

                const z = (i + 0.5) * eighth;

                studs.push([sx * railCentreX, z]);
                studs.push([sx * railCentreX, -z]);

            }

        }

        for (const sz of [-1, 1]) {

            for (let i = -1; i <= 1; i++) {

                diamonds.push([i * quarter, sz * railCentreZ]);

            }

            for (const x of [-quarter / 2, quarter / 2]) {

                studs.push([x, sz * railCentreZ]);

            }

        }

        return { diamonds, studs, railCentreX, railCentreZ };

    }

    _buildSights() {

        const { diamonds, studs } = this._sightPositions();

        const size = TABLE_VISUAL.DIAMOND_SIZE;

        // Recessed: the medallion sits just below the rail top
        // with a darker socket ring around it, so it reads as
        // inlaid rather than glued on.
        // ARENA (2026-12): plain diamonds, as the design board
        // draws its sights - the four-pointed star read as a
        // sparkle at phone size.
        const medallionGeometry = this._geo(
            extrudeFlat(
                createMedallionShape(0.25),
                0.016,
                0.006
            )
        );

        medallionGeometry.scale(size * 2, 1, size * 2);

        const socketGeometry = this._geo(
            extrudeFlat(
                createMedallionShape(0.25),
                0.008,
                0.003
            )
        );

        socketGeometry.scale(size * 2.5, 1, size * 2.5);

        // CP324: sights, sockets and studs sit ON the visible
        // timber surface, which the bevel puts 18 mm above
        // RAIL_HEIGHT.
        const y = TABLE_VISUAL.RAIL_SURFACE_Y;

        const diamondMesh = new THREE.InstancedMesh(
            medallionGeometry,
            this.materials.sight,
            diamonds.length
        );

        const socketMesh = new THREE.InstancedMesh(
            socketGeometry,
            this.materials.silverDark,
            diamonds.length
        );

        const matrix = new THREE.Matrix4();

        diamonds.forEach(([x, z], i) => {

            // Socket sits slightly proud, medallion inside it,
            // its top flush with the rail surface.
            matrix.makeTranslation(x, y - 0.008, z);
            socketMesh.setMatrixAt(i, matrix);

            matrix.makeTranslation(x, y - 0.012, z);
            diamondMesh.setMatrixAt(i, matrix);

        });

        diamondMesh.instanceMatrix.needsUpdate = true;
        socketMesh.instanceMatrix.needsUpdate = true;

        this._add(socketMesh, "DiamondSocket", false, true);
        this._add(diamondMesh, "Diamond", false, true);

        // Studs.
        const studGeometry = this._geo(
            new THREE.SphereGeometry(
                TABLE_VISUAL.STUD_RADIUS,
                10,
                6,
                0,
                Math.PI * 2,
                0,
                Math.PI / 2
            )
        );

        const studMesh = new THREE.InstancedMesh(
            studGeometry,
            this.materials.brass,
            studs.length
        );

        studs.forEach(([x, z], i) => {

            matrix.makeTranslation(x, y - 0.004, z);
            studMesh.setMatrixAt(i, matrix);

        });

        studMesh.instanceMatrix.needsUpdate = true;

        this._add(studMesh, "Stud", false, true);

    }

    // --------------------------------------------------------
    // Ornaments
    // --------------------------------------------------------
    //
    // Cast-metal flourishes at the four corners and beside each
    // pocket. Deliberately concentrated there rather than spread
    // over the table - decoration everywhere reads as noise.

    _buildOrnaments() {

        const d = this._dims();

        const shape = createFlourishShape();

        const geometry = this._geo(
            extrudeFlat(
                shape,
                TABLE_VISUAL.ORNAMENT_THICKNESS,
                TABLE_VISUAL.ORNAMENT_BEVEL
            )
        );

        // Flush with the rail top so it reads as inlay.
        //
        // ---- CP325: SEAT BY THE TOP, NOT BY THE ORIGIN ----
        //
        // CP324 corrected the datum to the visible rail surface and
        // six of the seven decorations became visible. This one did
        // not, because both ornaments shared ONE origin offset
        // (-0.010) while being drawn at two different scales:
        //
        //   corner  0.028 * 0.52 = 0.01456  ->  top 4.6 mm PROUD
        //   pocket  0.028 * 0.30 = 0.00840  ->  top 1.6 mm UNDER
        //
        // A shared origin offset cannot mean "flush" for two
        // scales, so the smaller flourish was buried by arithmetic
        // rather than by intent. Seating from the ornament's own
        // top removes the scale dependence entirely: both now sit
        // exactly as proud of the timber as the corner flourish was
        // authored to, whatever their scale, and a future scale
        // change cannot re-bury either one.
        //
        // PROUD is DERIVED from the corner flourish rather than
        // chosen, so the decoration that already rendered is
        // byte-identical - seatY(CORNER_ORNAMENT_SCALE) still
        // returns RAIL_SURFACE_Y - 0.010 exactly. The only mesh
        // that moves is the one that was invisible.
        const ornamentTop =
            TABLE_VISUAL.ORNAMENT_THICKNESS +
            TABLE_VISUAL.ORNAMENT_BEVEL;

        const proud =
            ornamentTop * TABLE_VISUAL.CORNER_ORNAMENT_SCALE -
            0.010;

        const seatY = (scale) =>
            TABLE_VISUAL.RAIL_SURFACE_Y + proud -
            ornamentTop * scale;

        // ---- four corners ----
        const cornerScale = TABLE_VISUAL.CORNER_ORNAMENT_SCALE;

        for (const sx of [-1, 1]) {

            for (const sz of [-1, 1]) {

                const ornament = new THREE.Mesh(
                    geometry,
                    this.materials.brass
                );

                // ARENA (2026-12): the corner is the pocket now, so
                // the flourish moves along the long rail to the open
                // timber short of the brass corner piece, lying
                // along the rail and facing out.
                ornament.position.set(
                    sx * (d.frameX - 10 * VISUAL_POCKET.UNIT),
                    seatY(cornerScale),
                    sz * (d.halfLength - 0.65)
                );

                ornament.scale.setScalar(cornerScale);

                ornament.rotation.y = sx > 0 ? -Math.PI / 2 : Math.PI / 2;

                this._add(ornament, "CornerOrnament", true, true);

            }

        }

        // ---- beside each pocket ----
        const pocketScale = TABLE_VISUAL.POCKET_ORNAMENT_SCALE;

        for (const position of pocketPositions()) {

            if (isCornerPocket(position)) {
                // Corners already carry the large flourish.
                continue;
            }

            for (const sz of [-1, 1]) {

                const ornament = new THREE.Mesh(
                    geometry,
                    this.materials.brass
                );

                // ARENA (2026-12): clear of the larger side pocket's
                // rim, on the outer half of the timber.
                ornament.position.set(
                    Math.sign(position.x) * (d.frameX - 0.14),
                    seatY(pocketScale),
                    position.z + sz * 0.53
                );

                ornament.scale.setScalar(pocketScale);

                ornament.rotation.y =
                    position.x > 0
                        ? Math.PI / 2
                        : -Math.PI / 2;

                this._add(ornament, "PocketOrnament", true, true);

            }

        }

    }

    // --------------------------------------------------------
    // ARENA SKIN (2026-12): the design canvas's table, in 3D
    // --------------------------------------------------------
    //
    // Purely visual layers from the Arena design boards
    // (GameplayPortrait, DesktopGame), none of which the physics
    // can see: the cloth art overlay, metal corner pieces and
    // side-pocket plates on the rail top, and the two lines that
    // set each cushion off from the timber and the cloth. Each is
    // non-pickable, casts no shadow and sits just above the surface
    // it decorates.
    _buildArenaSkin() {

        this._arenaTrim = [];

        this._buildTablePlate();
        this._buildClothArt();
        this._buildArenaCaps();
        this._buildCushionLines();

    }

    /**
     * Step455A: the design's dark plate under the table
     * (#0C0D11, 340x626 behind the 334x601 portrait table).
     * A rounded plane just under the rail top, extending a
     * little past the timber on every side; it turns with the
     * table, so both orientations get it. Visual only.
     */
    _buildTablePlate() {

        const d = this._dims();
        const w = d.frameX * 2 + 0.14;
        const h = d.frameZ * 2 + 0.48;
        const r = 0.34;
        const shape = new THREE.Shape();
        const x = -w / 2, y = -h / 2;
        shape.moveTo(x + r, y);
        shape.lineTo(x + w - r, y);
        shape.quadraticCurveTo(x + w, y, x + w, y + r);
        shape.lineTo(x + w, y + h - r);
        shape.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
        shape.lineTo(x + r, y + h);
        shape.quadraticCurveTo(x, y + h, x, y + h - r);
        shape.lineTo(x, y + r);
        shape.quadraticCurveTo(x, y, x + r, y);
        const geometry = this._geo(new THREE.ShapeGeometry(shape, 12));
        geometry.rotateX(-Math.PI / 2);
        const mesh = new THREE.Mesh(geometry,
            new THREE.MeshBasicMaterial({ color: 0x0c0d11 }));
        mesh.position.y = -0.06;
        mesh.raycast = () => {};
        this._tablePlate = this._add(mesh, "TablePlate", false, false);

    }

    _buildClothArt() {

        const texture = createClothArtTexture();

        if (!texture) {
            return;
        }

        this._clothArtTexture = texture;
        this._clothArtMaterial = new THREE.MeshBasicMaterial({
            map: texture,
            transparent: true,
            depthWrite: false,
            toneMapped: false
        });

        // The board's cloth rect (286 x 572 units) runs under the
        // cushions to the timber, so the overlay does too: its
        // vignette then covers the cloth in the pocket jaws as well.
        const d = this._dims();
        const geometry = this._geo(new THREE.PlaneGeometry(
            d.cushionBackX * 2, d.cushionBackZ * 2));
        geometry.rotateX(-Math.PI / 2);

        const mesh = new THREE.Mesh(geometry, this._clothArtMaterial);
        mesh.position.y = 0.0025;
        mesh.renderOrder = 1;
        mesh.raycast = () => {};

        this._add(mesh, "ClothArt", false, false);

    }

    /**
     * One flat metal plate from a THREE.Shape drawn in world x and
     * world z (the shape's y is world z).
     */
    _plate(shape, name) {

        const geometry = this._geo(new THREE.ExtrudeGeometry(shape, {
            depth: 0.012,
            bevelEnabled: true,
            bevelThickness: 0.004,
            bevelSize: 0.004,
            bevelSegments: 1,
            curveSegments: 20
        }));

        // +PI/2, not -PI/2: that keeps shape y on world +z. The
        // extrusion then points down, so the plate is lifted by its
        // own thickness to sit ON the timber.
        geometry.rotateX(Math.PI / 2);

        // Step455A: wood runs round every pocket - no grey
        // metal plate (Claude design). The cap shape stays,
        // wearing the rail timber so the border reads as wood.
        const mesh = new THREE.Mesh(geometry, this.materials.railWood);
        mesh.position.y = TABLE_VISUAL.RAIL_SURFACE_Y + 0.002 + 0.016;
        mesh.raycast = () => {};

        this._arenaTrim.push(this._add(mesh, name, false, true));

        return mesh;

    }

    _buildArenaCaps() {

        // ---- THE BOARD'S BRASS, CUT ROUND THE POCKETS ----
        //
        // GameplayPortrait draws an L of brass on each outer corner
        // and a plate behind each side pocket, then draws the pocket
        // over them. What is left to see is a crescent hugging the
        // pocket's rim and two short tips along the table's edge, so
        // that is what is built: each outline runs along the table
        // edge, turns in at the end of its arm, and comes back along
        // the pocket's own curve. In board units, from the table's
        // outer corner: the brass starts 2 in, is 16 deep, and each
        // arm is 40 long.
        const d = this._dims();
        const u = VISUAL_POCKET.UNIT;
        const X = d.frameX;
        const Z = d.frameZ;
        const R = TABLE_VISUAL.OUTER_CORNER_RADIUS;
        const edge = 2 * u;
        const arm = 40 * u;
        const cuts = this._railCuts();
        const pockets = visualPocketCircles();

        pockets.forEach((pocket, index) => {

            const cut = cuts[index];
            const sx = Math.sign(pocket.x);
            const sz = Math.sign(pocket.z);
            // Point on the cut ellipse, and its parametric angle.
            const angleOf = (x, z) => Math.atan2(
                (z - cut.z) / cut.ez, (x - cut.x) / cut.ex);
            const shape = new THREE.Shape();

            if (pocket.corner) {

                // Mirror a point given for the (+x, +z) corner.
                const P = (x, z) => new THREE.Vector2(sx * x, sz * z);
                const ox = X - edge;
                const oz = Z - edge;
                const r = R - edge;
                // Where the arm ends meet the pocket's cut.
                const kx = (X - arm - Math.abs(cut.x)) / cut.ex;
                const kz = (Z - arm - Math.abs(cut.z)) / cut.ez;
                const endOnZArm = P(
                    Math.abs(cut.x) + cut.ex * Math.sqrt(Math.max(0, 1 - kz * kz)),
                    Z - arm);
                const endOnXArm = P(
                    X - arm,
                    Math.abs(cut.z) + cut.ez * Math.sqrt(Math.max(0, 1 - kx * kx)));

                // Out along the z-arm's end, round the table's
                // corner, in along the x-arm's end ...
                const outline = [endOnZArm, P(ox, Z - arm), P(ox, oz - r)];
                for (let i = 1; i <= 24; i += 1) {
                    const t = (i / 24) * (Math.PI / 2);
                    outline.push(P(
                        ox - r + r * Math.cos(t),
                        oz - r + r * Math.sin(t)));
                }
                outline.push(P(X - arm, oz), endOnXArm);

                // ... and back along the pocket's rim, the short
                // way, which is the side facing the table's corner.
                const from = angleOf(endOnXArm.x, endOnXArm.y);
                let to = angleOf(endOnZArm.x, endOnZArm.y);
                let delta = to - from;
                while (delta > Math.PI) { delta -= Math.PI * 2; }
                while (delta < -Math.PI) { delta += Math.PI * 2; }
                for (let i = 1; i < 40; i += 1) {
                    const t = from + (delta * i) / 40;
                    outline.push(new THREE.Vector2(
                        cut.x + cut.ex * Math.cos(t),
                        cut.z + cut.ez * Math.sin(t)));
                }

                shape.setFromPoints(outline);
                this._plate(shape, "ArenaCap");

                return;

            }

            // ---- SIDE POCKET: A COLLAR, NOT A SQUARE (2026-12-08) ----
            //
            // This was a 14 x 36 rectangle behind the hole, of which
            // two square tips showed either side of the rim. Beside
            // the corners' curved caps it read as unfinished: sharp
            // corners on a round pocket (the owner asked whether the
            // middle pockets looked right; they did not).
            //
            // Now it is a collar: a band of even width that follows
            // the pocket's own rim round its outer half, trimmed flat
            // where it meets the table's edge - the same idea as the
            // corner caps, which also come back along the pocket's
            // curve. Looks only: the hole, the rail cut and every
            // collider are exactly where they were.
            const band = 7 * u;
            const outerX = X - edge;
            // How far round the rim the collar reaches, measured from
            // straight out of the table: just past the half way
            // (Batch F: 104 degrees put the silver tips inboard of
            // the cushions' back line once the hole went round and
            // moved toward the nose - bright tips hovering over the
            // jaws were half of the crooked look).
            const reach = (92 * Math.PI) / 180;
            const STEPS = 28;
            // straight out of the table is angle 0 on the +x side and
            // PI on the -x side
            const out = sx > 0 ? 0 : Math.PI;
            const clampX = (x) => sx * Math.min(Math.abs(x), outerX);
            const outline = [];

            // out along the collar's outer edge ...
            for (let i = 0; i <= STEPS; i += 1) {
                const t = out - reach + (2 * reach * i) / STEPS;
                outline.push(new THREE.Vector2(
                    clampX(cut.x + (cut.ex + band) * Math.cos(t)),
                    cut.z + (cut.ez + band) * Math.sin(t)));
            }

            // ... and back along the pocket's rim.
            for (let i = STEPS; i >= 0; i -= 1) {
                const t = out - reach + (2 * reach * i) / STEPS;
                outline.push(new THREE.Vector2(
                    clampX(cut.x + cut.ex * Math.cos(t)),
                    cut.z + cut.ez * Math.sin(t)));
            }

            const plate = new THREE.Shape();
            plate.setFromPoints(outline);
            this._plate(plate, "ArenaSidePlate");

        });

    }

    _buildCushionLines() {

        // Two lines per cushion, both from the board: the light one
        // where the rubber meets the timber (#6fe0a4 at 35%), and
        // the dark one on the cloth under the nose (black at 38%,
        // 2.5 units wide) that lifts the cushion off the bed.
        const back = TABLE_VISUAL.CUSHION_DEPTH - 0.006;
        const y = TABLE_VISUAL.CUSHION_NOSE_HEIGHT * 1.08 + 0.002;
        const halfWidth = TABLE.PLAY_WIDTH / 2;
        const halfLength = TABLE.PLAY_LENGTH / 2;
        const shadeWidth = 2.5 * VISUAL_POCKET.UNIT;

        this._cushionShadeMaterial = new THREE.MeshBasicMaterial({
            color: 0x000000,
            transparent: true,
            opacity: 0.38,
            depthWrite: false
        });

        for (const segment of cushionSegments()) {

            const alongZ = segment.axis === "x";
            const length = alongZ ? segment.sizeZ : segment.sizeX;

            const strip = (width, material, offset, height, name) => {
                const geometry = this._geo(new THREE.PlaneGeometry(
                    alongZ ? width : length,
                    alongZ ? length : width));
                geometry.rotateX(-Math.PI / 2);
                const mesh = new THREE.Mesh(geometry, material);
                mesh.position.set(
                    alongZ ? segment.sign * (halfWidth + offset) : segment.x,
                    height,
                    alongZ ? segment.z : segment.sign * (halfLength + offset));
                mesh.renderOrder = 2;
                mesh.raycast = () => {};
                this._add(mesh, name, false, false);
            };

            strip(0.012, this.materials.cushionLine, back, y, "CushionLine");
            strip(shadeWidth, this._cushionShadeMaterial,
                -shadeWidth / 2, 0.003, "CushionShade");

        }

    }

    // --------------------------------------------------------
    // Spots and lines
    // --------------------------------------------------------

    _buildSpots() {

        const spotGeometry = this._geo(
            new THREE.CircleGeometry(0.05, 20)
        );

        const quarter = TABLE.PLAY_LENGTH / 4;

        for (const z of [-quarter, quarter]) {

            const spot = new THREE.Mesh(
                spotGeometry,
                this.materials.sight
            );

            spot.rotation.x = -Math.PI / 2;
            // Step496: above the cloth-art overlay (y 0.0025,
            // renderOrder 1), which was dimming the spots and the
            // head string to invisibility on phones (Claude
            // FinalMatch draws both plainly on the cloth).
            spot.position.set(0, 0.0035, z);
            spot.renderOrder = 2;

            this._add(spot, "Spot", false, false);

        }

        const lineGeometry = this._geo(
            new THREE.PlaneGeometry(
                TABLE.PLAY_WIDTH,
                0.018
            )
        );

        const lineMaterial = this.materials.sight.clone();

        lineMaterial.transparent = true;
        lineMaterial.opacity = 0.30;

        this._headStringMaterial = lineMaterial;

        const line = new THREE.Mesh(
            lineGeometry,
            lineMaterial
        );

        line.rotation.x = -Math.PI / 2;
        line.position.set(0, 0.0035, quarter);
        line.renderOrder = 2;

        this._add(line, "HeadString", false, false);

    }

    // --------------------------------------------------------
    // Cue rack
    // --------------------------------------------------------
    //
    // Purely decorative and well outside the playing area, so it
    // never interacts with physics. Sits beyond the frame on one
    // long side, echoing the reference images.

    _buildCueRack() {

        const d = this._dims();

        const rack = new THREE.Group();

        rack.name = "CueRack";

        const x = d.cabinetX + 0.55;

        const railGeometry = this._geo(
            new THREE.TorusGeometry(0.42, 0.035, 8, 20, Math.PI)
        );

        const postGeometry = this._geo(
            new THREE.CylinderGeometry(0.045, 0.045, 1.5, 10)
        );

        for (const z of [-0.9, 0.9]) {

            const post = new THREE.Mesh(
                postGeometry,
                this.materials.silverDark
            );

            post.position.set(x, 0.4, z);

            post.castShadow = true;

            rack.add(post);

        }

        for (let i = 0; i < 3; i++) {

            const hoop = new THREE.Mesh(
                railGeometry,
                this.materials.silver
            );

            hoop.position.set(x, 0.9 - i * 0.45, 0);
            hoop.rotation.y = Math.PI / 2;
            hoop.rotation.z = Math.PI / 2;

            hoop.castShadow = true;

            rack.add(hoop);

        }

        this.group.add(rack);

    }

    // --------------------------------------------------------
    // Cleanup
    // --------------------------------------------------------
    // Venue decoration (CP270)
    // --------------------------------------------------------
    //
    // ---- WHY THIS IS NOT A REBUILD ----
    //
    // Pool3D.applyEnvironment() has one rule, stated in its own
    // header and worth keeping: it writes colour, roughness,
    // metalness and intensity onto objects that already exist. It
    // builds nothing, loads nothing and disposes nothing, because
    // it runs at the start of a PAID match and a geometry rebuild
    // there is a frame hitch on a table somebody has money on.
    //
    // A venue decoration system could easily have broken that -
    // "venue 5 has more ornament" sounds like more geometry. It is
    // not built that way. Every decorative element exists on every
    // table, once, and a venue chooses:
    //
    //   * whether it is VISIBLE
    //   * which shared MATERIAL it uses
    //   * for instanced details, HOW MANY instances draw
    //     (InstancedMesh.count, which is free to change)
    //
    // So the draw-call ceiling is fixed by construction: the
    // premium table is not heavier than the plain one, and the
    // plain one is LIGHTER because hidden meshes are skipped.
    //
    // ---- AND IT TOUCHES NO PHYSICS ----
    //
    // Nothing here reads or writes TABLE, pocketPositions(),
    // cushionSegments(), cushionFacings() or pocketMouths(). It
    // sets `visible`, swaps a material reference, sets an instance
    // count and scales one colour. The collider digest is asserted
    // unchanged in VenueDecorTest.

    /**
     * Remembers the decorative meshes so applyDecor() is a lookup
     * rather than a scene-graph walk on every match start.
     *
     * Called at the end of construction; the names are the ones
     * _add() already assigns.
     */
    _indexDecor() {

        const wanted = [
            "Diamond", "DiamondSocket", "Stud",
            "CornerOrnament", "PocketOrnament",
            "RailAccent", "RailInsert"
        ];

        this.decor = {};

        for (const name of wanted) {
            this.decor[name] = [];
        }

        for (const child of this.group.children) {

            if (Object.hasOwn(this.decor, child.name)) {
                this.decor[child.name].push(child);
            }

        }

        // The full instance count each InstancedMesh was built
        // with. Density is applied as a fraction of this, so
        // repeated calls cannot ratchet the count downward.
        this._decorFullCount = {};

        for (const name of ["Diamond", "DiamondSocket", "Stud"]) {

            const mesh = this.decor[name][0];

            this._decorFullCount[name] = mesh
                ? mesh.count
                : 0;

        }

        // The shaft's authored colour, kept so interiorLevel is
        // always applied to the ORIGINAL rather than to whatever
        // the previous venue left behind.
        this._pocketShaftBase =
            this.materials.pocketShaft
                ? this.materials.pocketShaft.color.clone()
                : null;

    }

    /**
     * Applies one venue's decoration.
     *
     * Idempotent and order-independent: calling it twice with the
     * same config leaves the table identical, and calling it with
     * venue 1 after venue 5 fully undoes venue 5. That matters
     * because a player can go from a high-roller table to a pool
     * hall in one session on one Pool3D instance.
     *
     * A missing or malformed config is ignored rather than
     * throwing. A cosmetic lookup must never be able to fail a
     * paid match - the same rule findEnvironment() already follows.
     *
     * @param {object|null|undefined} decor - the venue's `decor`
     * @returns {boolean} true if anything was applied
     */
    applyDecor(decor) {

        if (!decor || typeof decor !== "object") {
            return false;
        }

        if (!this.decor) {
            this._indexDecor();
        }

        const material = (name, fallback) =>
            (typeof name === "string" && this.materials[name])
                ? this.materials[name]
                : fallback;

        const show = (name, visible) => {
            for (const mesh of this.decor[name]) {
                mesh.visible = visible === true;
            }
        };

        const setMaterial = (name, material_) => {
            for (const mesh of this.decor[name]) {
                if (material_) { mesh.material = material_; }
            }
        };

        // ---- inlay: the sights, and their sockets ----
        const inlay = decor.inlay || {};

        show("Diamond", inlay.visible);
        show("DiamondSocket", inlay.visible && inlay.sockets);

        setMaterial("Diamond",
            material(inlay.material, this.materials.sight));

        // Density as a FRACTION of the authored count, clamped, so
        // a venue can thin the sights without the geometry
        // changing. Whole instances only - half a diamond is not a
        // thing.
        const density = Number.isFinite(inlay.density)
            ? Math.max(0, Math.min(1, inlay.density))
            : 1;

        for (const name of ["Diamond", "DiamondSocket"]) {

            const mesh = this.decor[name][0];

            if (mesh) {
                mesh.count = Math.round(
                    this._decorFullCount[name] * density);
            }

        }

        // ---- studs ----
        const studs = decor.studs || {};

        show("Stud", studs.visible);
        setMaterial("Stud",
            material(studs.material, this.materials.brass));

        // ---- ornament ----
        const ornaments = decor.ornaments || {};

        const corners = Number.isFinite(ornaments.corners)
            ? Math.max(0, Math.min(4, Math.round(ornaments.corners)))
            : 0;

        this.decor.CornerOrnament.forEach((mesh, index) => {
            mesh.visible = index < corners;
        });

        show("PocketOrnament", ornaments.sidePockets);

        setMaterial("CornerOrnament",
            material(ornaments.material, this.materials.silver));
        setMaterial("PocketOrnament",
            material(ornaments.material, this.materials.silver));

        // ---- the rail accent line ----
        // Arena caps: brass where the venue's trim is gold
        // (premium styles, PRO upward). Below that the caps wear
        // the rail timber (Step496, Claude FinalMatch: wood runs
        // round every pocket, brown rim, no silver plate - the
        // Step455A wood plate was being repainted silver here).
        const goldTrim = ["premium", "luxury", "elite"]
            .includes(decor.style);
        for (const mesh of this._arenaTrim || []) {
            mesh.material = goldTrim
                ? this.materials.brass
                : this.materials.railWood;
        }

        // ---- the band at the table's outer edge (2026-12-07) ----
        // Timber below the gold venues, brass (or platinum) above.
        const edgeBand = decor.edgeBand || {};

        setMaterial("RailInsert",
            material(edgeBand.material, this.materials.insertWood));

        const accent = decor.railAccent || {};

        show("RailAccent", accent.visible);
        setMaterial("RailAccent",
            material(accent.material, this.materials.silverDark));

        // ---- pocket interior depth ----
        //
        // interiorLevel 0 leaves the authored colour; 1 takes it
        // to near-black. Applied to the stored base every time, so
        // it is a set and not a multiply-accumulate.
        const level = Number.isFinite(decor.pocket
            && decor.pocket.interiorLevel)
            ? Math.max(0, Math.min(1, decor.pocket.interiorLevel))
            : 0;

        if (this._pocketShaftBase && this.materials.pocketShaft) {

            // 1 -> 0.25 of the authored value. Never 0: a pure
            // black wall loses the silhouette of the ball dropping
            // past it, which is the one thing the throat is for.
            const scale = 1 - 0.75 * level;

            this.materials.pocketShaft.color
                .copy(this._pocketShaftBase)
                .multiplyScalar(scale);

        }

        return true;

    }

    // --------------------------------------------------------
    // The venue's rail skin (2026-12-07)
    // --------------------------------------------------------

    /**
     * The rail band as RailSkins paints it: the table's outer edge,
     * how deep the timber is, where each strip of it lies (measured
     * inward from the outer edge, in world units) and where the
     * pockets cut into it. Every number comes from the builders
     * above, so the paint stays registered with the meshes on top
     * of it - the inlay band, the sights, the groove.
     */
    railLayout() {

        if (this._railLayout) {
            return this._railLayout;
        }

        const d = this._dims();
        const u = VISUAL_POCKET.UNIT;
        const band = d.frameX - d.cushionBackX;
        const insert0 = 0.03;
        const insert1 = insert0 + TABLE_VISUAL.INSERT_WIDTH;

        this._railLayout = Object.freeze({
            frameX: d.frameX,
            frameZ: d.frameZ,
            band,
            fields: Object.freeze({
                edge: Object.freeze([0, insert0]),
                insert: Object.freeze([insert0, insert1]),
                // _sightPositions(): 10u in; _buildRailAccent(): the
                // groove 3u wide, centred 14.5u in.
                sights: Object.freeze([insert1, 13 * u]),
                groove: Object.freeze([13 * u, 16 * u]),
                inner: Object.freeze([16 * u, band])
            }),
            rims: Object.freeze(visualPocketCircles().map((c) =>
                Object.freeze({ x: c.x, z: c.z, rx: c.rimX, rz: c.rimZ })))
        });

        return this._railLayout;

    }

    /**
     * Puts a venue's rail on the table: its painted colour, surface
     * (roughness and real metal) and glow, on the one rail material.
     *
     * Not a rebuild, the rule applyDecor() keeps: the rail geometry
     * is untouched, and the material only swaps which textures it
     * reads. It always reads the same KINDS of texture - colour,
     * surface, glow - so changing venue never recompiles its shader
     * on a paid table; that happens once, when the first venue is
     * applied at boot. Painting is the only real work, and
     * prepareRailSkin() does it ahead of the match.
     *
     * Never throws. With no design, or no canvas to paint on
     * (headless), the rail keeps the tinted grain it was given.
     *
     * @param {object} env - a TABLE_ENVIRONMENTS entry
     * @returns {boolean} whether a skin was applied
     */
    applyRailSkin(env) {

        const material = this.materials && this.materials.railWood;

        if (!material) {
            return false;
        }

        const current = this._railSkin ? this._railSkin.id : null;
        const skin = getRailSkin(env, this.railLayout(), current);

        if (!skin) {
            return false;
        }

        if (!this._railSkin) {
            // The first skin adds two maps the plain rail did not
            // have; three must build the shader that reads them.
            material.needsUpdate = true;
        }

        material.map = skin.map;
        material.roughnessMap = skin.surface;
        material.metalnessMap = skin.surface;
        material.emissiveMap = skin.glow;

        // The skin carries its own colour, roughness and metal, so
        // the venue's tint and the material's scalars step aside.
        material.color.setHex(0xffffff);
        material.roughness = 1;
        material.metalness = 1;
        material.emissive.setHex(0xffffff);
        material.emissiveIntensity = skin.glowIntensity;

        this._railSkin = skin;

        return true;

    }

    /**
     * Paints a venue's rail before it is needed - while the player
     * waits for an opponent - so applying it at the match's start
     * is only a texture swap. Safe to call any number of times.
     */
    prepareRailSkin(env) {

        const current = this._railSkin ? this._railSkin.id : null;

        return getRailSkin(env, this.railLayout(), current) !== null;

    }

    // --------------------------------------------------------

    dispose() {

        for (const geometry of this._geometries) {
            geometry.dispose();
        }

        this._geometries.length = 0;

        if (this._headStringMaterial) {
            this._headStringMaterial.dispose();
            this._headStringMaterial = null;
        }

        if (this._clothArtMaterial) {
            this._clothArtMaterial.dispose();
            this._clothArtMaterial = null;
        }

        if (this._clothArtTexture) {
            this._clothArtTexture.dispose();
            this._clothArtTexture = null;
        }

        for (const material of Object.values(this._pocketHoleMaterials || {})) {
            if (material.map) {
                material.map.dispose();
            }
            material.dispose();
        }

        this._pocketHoleMaterials = {};

        if (this._cushionShadeMaterial) {
            this._cushionShadeMaterial.dispose();
            this._cushionShadeMaterial = null;
        }

        disposeRailSkins();
        this._railSkin = null;

        // Shared materials are owned by TableMaterials and
        // released with disposeTableMaterials().

    }

}
