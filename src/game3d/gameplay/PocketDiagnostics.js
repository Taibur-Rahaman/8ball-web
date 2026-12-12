import * as THREE from "three";

import {
    TABLE,
    TABLE_VISUAL,
    pocketPositions,
    isCornerPocket
} from "../table/PoolTable.js";

import { BALL_RADIUS } from "../physics/PhysicsConstants.js";

// ============================================================
// POCKET DIAGNOSTICS
// ============================================================
//
// Temporary instrumentation for the pocket geometry pass.
// Delete once the table is signed off.
//
// Exposed on window as poolGame.validatePocketGeometry() and
// poolGame.testPocketApproach() by GameplayScene.

/**
 * Compares the visual mouth against the Rapier sensor for all
 * six pockets.
 *
 * @param {PoolTable} table
 * @param {PhysicsWorld3D} physicsWorld
 */
export function validatePocketGeometry(table, physicsWorld) {

    const mouthRadius = TABLE_VISUAL.POCKET_MOUTH_RADIUS;
    const sensorRadius = TABLE.POCKET_RADIUS;

    // Where the visual pocket groups actually sit.
    const visual = [];

    table.group.traverse((o) => {

        if (
            o.name === "CornerPocket" ||
            o.name === "SidePocket"
        ) {

            visual.push({
                x: o.position.x,
                z: o.position.z,
                type: o.name
            });

        }

    });

    const rows = [];

    let worstCentre = 0;

    pocketPositions().forEach((p, i) => {

        const sensor = physicsWorld.colliders.pockets[i];

        const v = visual.find(
            (q) =>
                Math.abs(q.x - p.x) < 1e-6 &&
                Math.abs(q.z - p.z) < 1e-6
        );

        const centreError = Math.max(
            Math.abs(sensor.x - p.x),
            Math.abs(sensor.z - p.z),
            v ? Math.abs(v.x - p.x) : 99,
            v ? Math.abs(v.z - p.z) : 99
        );

        worstCentre = Math.max(worstCentre, centreError);

        rows.push({
            pocket: i,
            type: v ? v.type : "MISSING",
            visualCentre: `(${p.x.toFixed(4)}, ${p.z.toFixed(4)})`,
            visualRadius: mouthRadius.toFixed(4),
            sensorCentre:
                `(${sensor.x.toFixed(4)}, ${sensor.z.toFixed(4)})`,
            sensorRadius: sensorRadius.toFixed(4),
            centreError: centreError.toFixed(6),
            openingDiameter: (mouthRadius * 2).toFixed(4),
            ballDiameter: (BALL_RADIUS * 2).toFixed(4)
        });

    });

    const corners = visual.filter(
        (v) => v.type === "CornerPocket"
    ).length;

    const sides = visual.filter(
        (v) => v.type === "SidePocket"
    ).length;

    const summary = {
        cornerPockets: corners,
        sidePockets: sides,
        ballDiameter: BALL_RADIUS * 2,
        openingDiameter: mouthRadius * 2,
        sensorDiameter: sensorRadius * 2,
        radiusDifference: Math.abs(mouthRadius - sensorRadius),
        worstCentreError: worstCentre,

        // Distance from the pocket centre at which the sensor
        // first overlaps the ball. This is the number that
        // decides whether a ball vanishes early.
        sensorTriggerDistance: sensorRadius + BALL_RADIUS,

        passes:
            corners === 4 &&
            sides === 2 &&
            worstCentre < 0.005 &&
            Math.abs(mouthRadius - sensorRadius) < 0.01
    };

    return { rows, summary };

}

/**
 * Walks a ball slowly toward a pocket and records exactly where
 * it stops being visible.
 *
 * Uses setPosition rather than velocity so the approach is
 * controlled and repeatable - this measures geometry, not
 * dynamics.
 *
 * @param {GameplayScene} scene
 * @param {{x:number,z:number}} pocket
 * @param {{x:number,z:number}} approachDir - unit, pointing at
 *   the pocket
 */
export function testPocketApproach(
    scene,
    pocket,
    approachDir,
    startDistance = 0.6
) {

    const ball = scene.rack.getBall(1) || scene.rack.cueBall;

    const dir = new THREE.Vector2(
        approachDir.x,
        approachDir.z
    ).normalize();

    // Park every other ball far from the test pocket.
    for (const other of scene.rack.balls) {

        if (other === ball) continue;

        if (scene.pockets.isPocketed(other)) continue;

        other.setPosition(0, 0.2 * (other.number - 7));

    }

    const result = {
        pocket,
        steps: [],
        vanishedAt: null,
        enteredMouth: false,
        blocked: false
    };

    const mouth = TABLE_VISUAL.POCKET_MOUTH_RADIUS;

    let distance = startDistance;

    const step = 0.01;

    while (distance > -0.05) {

        const x = pocket.x - dir.x * distance;
        const z = pocket.z - dir.y * distance;

        ball.setPosition(x, z);
        ball.stop();

        // One physics step so the sensor query runs.
        scene.step(1 / 60);

        const gone =
            scene.pockets.isPocketed(ball) ||
            scene.pockets.isAnimating(ball);

        result.steps.push({
            distance: Number(distance.toFixed(3)),
            visible: !gone
        });

        if (gone) {

            result.vanishedAt = distance;

            // Did it reach the visible opening first?
            result.enteredMouth =
                distance <= mouth + BALL_RADIUS + 1e-6;

            break;

        }

        distance -= step;

    }

    result.mouthRadius = mouth;
    result.ballRadius = BALL_RADIUS;

    // How far outside the visible mouth the ball disappeared.
    result.earlyBy =
        result.vanishedAt === null
            ? null
            : Number(
                (
                    result.vanishedAt -
                    (mouth + BALL_RADIUS)
                ).toFixed(4)
            );

    return result;

}
