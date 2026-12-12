import * as THREE from "three";

import GameplayScene from "../../src/game3d/gameplay/GameplayScene.js";

import {
    FIXED_TIMESTEP,
    BALL_RADIUS
} from "../../src/game3d/physics/PhysicsConstants.js";

import ShotController3D
    from "../../src/game3d/gameplay/ShotController3D.js";

// ============================================================
// SERVER POOL SIMULATION - authoritative physics
// ============================================================
//
// Runs the real 8-ball simulation on the server and produces the
// authoritative shot result.
//
// ---- why it reuses the client's code ----
// This wraps GameplayScene, the same class the browser renders
// with. That was a deliberate design goal, verified before
// building: the whole stack - PhysicsWorld3D, PoolBall, PoolRack,
// RollingModel, PocketController, ContactTracker, GameRules -
// runs in Node with no DOM.
//
// The alternative was a "server physics engine" reimplementing
// the same maths. That is how client and server drift: two
// implementations, two sets of constants, and a divergence nobody
// notices until a player disputes a shot. Sharing the code makes
// parity exact by construction rather than something to chase,
// and satisfies the rule that no physics constant is duplicated.
//
// ---- cost, stated honestly ----
// It pulls Three.js onto the server and builds 16 sphere
// geometries plus a THREE.Scene per match. That is memory the
// server does not strictly need. It buys guaranteed parity, which
// for a money game is the right trade - but it is a real cost and
// a candidate for a headless PoolBall later.
//
// Nothing here renders. The scene exists only because
// GameplayScene attaches meshes to one.

// Hard ceiling on a single shot's simulation. The loop below
// advances one FRAME_DELTA per iteration, so at 1/60 this is 60
// seconds of simulated time - far beyond any real shot. Its job
// is to guarantee the event loop is never held hostage by a
// pathological state.
//
// CP96: this comment previously said "at 1/480", which is the
// substep rate, not the loop's rate. The 60-second figure was
// right; the reasoning behind it was not. The distinction matters
// because stats.steps counts ITERATIONS - one reported step is
// 1/60 s and eight 1/480 Rapier substeps, so a 192-step shot is
// 3.200 simulated seconds, not 0.400.
export const MAX_SIMULATION_STEPS = 3600;

// The server advances the simulation one FRAME at a time, at the
// client's render cadence - NOT one physics tick at a time.
//
// This distinction was measured, not assumed. GameplayScene.step()
// takes a frame delta and substeps internally at FIXED_TIMESTEP,
// driving RollingModel once per SUBSTEP from _afterSubstep (CP15 -
// the comment here previously said "once per call", which stopped
// being true when the model moved into the substep loop). Feeding
// step() FIXED_TIMESTEP directly therefore ran the whole frame
// pipeline eight times more often per unit of simulated time than
// the browser does, and the two diverged by 5.09 units on a
// break - completely different final positions.
//
// Stepping both sides at 1/60 makes the two byte-identical. The
// physics itself was never the problem, and no physics constant
// was touched to fix it.
export const FRAME_DELTA = 1 / 60;

export default class ServerPoolSimulation {

    constructor(scene) {

        this.scene = scene;
        this.gameplay = null;

        this.lastStats = null;

    }

    static async create() {

        const simulation = new ServerPoolSimulation(
            new THREE.Scene()
        );

        simulation.gameplay = await GameplayScene.create({
            scene: simulation.scene
        });

        return simulation;

    }

    get rack() {
        return this.gameplay.rack;
    }

    get rules() {
        return this.gameplay.rules;
    }

    // --------------------------------------------------------
    // Shot execution
    // --------------------------------------------------------

    /**
     * Applies a shot and simulates it to completion.
     *
     * The client's role ends at direction + power + cue-tip
     * offset. Everything below - contacts, pots, scratch, rails -
     * is derived here from Rapier, never accepted from a client.
     *
     * ---- ENGLISH IS AN OFFSET, NOT A SPIN ----
     * englishX/englishY say WHERE THE TIP LANDS on the ball, in
     * normalised disc coordinates. No angular velocity is computed
     * in this file and none is accepted from the network. The
     * values are handed to the same ShotController3D the browser
     * uses, which calls the same CueStrike model - so there is one
     * strike implementation in the codebase, and the server cannot
     * silently disagree with the client about what a draw shot
     * does. That is the same argument this class already makes for
     * reusing GameplayScene wholesale.
     *
     * Both default to centre-ball, so a caller that passes only
     * direction and power simulates exactly the shot it always
     * did.
     *
     * @param {{x:number,z:number}} direction - unit vector
     * @param {number} power - normalised 0..1
     * @param {number} englishX - lateral tip offset, -1..1
     * @param {number} englishY - vertical tip offset, -1..1
     * @param {number|null} calledPocket - nominated 8-ball pocket,
     *   0-5, or null. The pocket the shooter NAMED; never where
     *   the 8 actually went.
     * @returns {object} authoritative outcome
     */
    executeShot(
        direction,
        power,
        englishX = 0,
        englishY = 0,
        calledPocket = null
    ) {

        const started = Date.now();

        const gameplay = this.gameplay;

        // Same power curve as the client, from the same class -
        // not a second implementation of it.
        gameplay.aim.direction.set(direction.x, 0, direction.z)
            .normalize();

        // Set on EVERY shot, including a centre-ball one.
        //
        // This object outlives the shot - one GameplayScene serves
        // the whole match - so leaving the fields alone would let a
        // previous stroke's english carry into this one. Assigning
        // unconditionally is what makes each shot a function of its
        // own input; ShotController3D.reset() clears them too, and
        // both together are what section I of
        // ServerEnglishAuthorityTest exercises.
        gameplay.shot.englishX = englishX;
        gameplay.shot.englishY = englishY;

        // ---- THE NOMINATION, NOT THE OUTCOME ----
        //
        // Set unconditionally for the same reason as english, and
        // the stakes are higher: a nomination left standing would
        // decide the NEXT shot's 8-ball, not merely bend its
        // trajectory. Passing null explicitly is what makes each
        // shot a function of its own input.
        //
        // Where the 8 actually goes is not set here and is never
        // accepted from a caller. It comes from the pocket sensor
        // that fires inside this simulation, and GameRules
        // compares the two.
        gameplay.shot.setCalledPocket(calledPocket);

        gameplay.contacts.reset();

        const record = gameplay.takeShotInstant(power);

        if (!record) {
            return { accepted: false, reason: "SHOT_REJECTED" };
        }

        // ---- simulate until the shot RESOLVES ----
        //
        // The exit condition is the rules producing a verdict,
        // not a rest check of our own. TurnController already
        // owns rest detection with a stability window; running a
        // second, near-identical check here broke the loop one
        // step early, before onShotComplete fired, and the
        // verdict came back null.
        //
        // Waiting on lastResult means physics, pocket animations
        // and rules have all completed - the ordering the brief
        // requires - with no duplicated threshold.
        const before = gameplay.rules.lastResult;

        let steps = 0;
        let settled = false;

        while (steps < MAX_SIMULATION_STEPS) {

            gameplay.step(FRAME_DELTA);

            steps += 1;

            if (
                gameplay.rules.lastResult &&
                gameplay.rules.lastResult !== before
            ) {
                settled = true;
                break;
            }

        }

        const elapsed = Date.now() - started;

        this.lastStats = {
            steps,
            settled,
            milliseconds: elapsed,
            simulatedSeconds: steps * FRAME_DELTA
        };

        if (!settled) {

            // Abort safely rather than hanging. The caller marks
            // the match state invalid; it must not silently
            // proceed on a half-simulated shot.
            return {
                accepted: false,
                reason: "SIMULATION_TIMEOUT",
                stats: this.lastStats
            };

        }

        return {
            accepted: true,
            result: gameplay.rules.lastResult,
            stats: this.lastStats,
            state: this.snapshot()
        };

    }

    // ---- REMOVED IN CP103: _allResting()
    //
    // A second rest check with no callers. executeShot() exits on
    // gameplay.rules.lastResult changing, not on a rest poll - see
    // the note there on why a duplicate threshold broke the loop a
    // step early. Rest detection belongs to TurnController3D, which
    // runs inside gameplay.step() and already filters pocketed and
    // animating balls.

    // --------------------------------------------------------
    // State
    // --------------------------------------------------------

    /**
     * Authoritative positions and rotations. No rendering data.
     */
    snapshot() {

        const gameplay = this.gameplay;

        const balls = [];

        for (const ball of gameplay.rack.balls) {

            if (gameplay.pockets.isPocketed(ball)) {
                continue;
            }

            if (!ball.body) {
                continue;
            }

            const p = ball.body.translation();
            const q = ball.body.rotation();

            balls.push({
                id: ball.number,
                x: p.x,
                y: p.y,
                z: p.z,
                qx: q.x,
                qy: q.y,
                qz: q.z,
                qw: q.w
            });

        }

        const cue = balls.find((b) => b.id === 0) || null;

        return {
            balls: balls.filter((b) => b.id !== 0),
            cueBall: cue,
            pottedBalls: [...gameplay.rules.pottedBalls]
        };

    }

    /** Places the cue ball; caller must have validated legality. */
    placeCueBall(x, z) {

        const cueBall = this.gameplay.rack.cueBall;

        cueBall.stop();

        cueBall.body.setTranslation(
            { x, y: BALL_RADIUS, z },
            true
        );

        cueBall.stop();

        this.gameplay.ballInHand.end();
        this.gameplay.rules.clearBallInHand();

        return { x, z };

    }

    /**
     * Server-side placement legality, including ball overlap -
     * which PoolMatchState alone could not check, because it does
     * not track positions.
     */
    canPlaceCueBall(x, z, zone) {

        return this.gameplay.ballInHand.canPlaceCueBall({ x, z }, zone);

    }

    reset() {

        this.gameplay.resetGame();

        return this.snapshot();

    }

    dispose() {

        if (this.gameplay) {
            this.gameplay.dispose();
            this.gameplay = null;
        }

    }

}

export { FIXED_TIMESTEP, ShotController3D };
