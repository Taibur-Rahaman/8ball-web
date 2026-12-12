import PhysicsWorld from "../../physics/PhysicsWorld.js";
import Table from "../../game/Table.js";
import Vector2 from "../../math/Vector2.js";
import ServerRack from "./ServerRack.js";

// Canonical table size for server-side validation. The client
// currently derives table size from the renderer's viewport
// (game/scenes/BallDemoScene.js -> `this.game.renderer.screen
// .width/height`), which is NOT fixed - different screens produce
// different table/rail/pocket coordinates. That mismatch has to be
// closed (client should simulate in this same fixed logical space
// and only scale for display) before server validation is fully
// trustworthy. This constant is the space the server assumes.
const TABLE_WIDTH = 1280;
const TABLE_HEIGHT = 640;
const TABLE_MARGIN = 40;

const POCKET_RADIUS = 22;

// Hard ceiling on shot power, independent of whatever the client
// claims a cue's stats multiply out to. Set generously above what
// the strongest cue currently in the game data reaches
// (power up to 200 * force up to ~5.0 = ~1000) so legitimate
// shots aren't clipped.
//
// This is a stopgap, not real cue validation: right now the
// server has no way to confirm the shooter actually owns/has
// equipped the cue whose force multiplier produced this power.
// Once the cue inventory/wallet backend (GDD Phase 4/5/8) exists,
// this should be replaced with: look up the player's equipped
// cue server-side, compute the expected max power from *that*,
// and reject anything above it - rather than trusting a client-
// reported number at all.
const MAX_SHOT_POWER = 1000;

// Physics settle loop guards.
const FIXED_DELTA = 1 / 120;
const MAX_SETTLE_SECONDS = 12;

export default class MatchSimulation {

    constructor() {

        this.world = new PhysicsWorld();

        this.table = new Table(
            TABLE_WIDTH,
            TABLE_HEIGHT,
            TABLE_MARGIN
        );

        this.pockets = this._buildPockets();

        const { balls, cueBall } =
            ServerRack.create(this.world);

        this.balls = balls;
        this.cueBall = cueBall;

    }

    _buildPockets() {

        const margin = TABLE_MARGIN;
        const w = TABLE_WIDTH;
        const h = TABLE_HEIGHT;

        return [
            { x: margin, y: margin },
            { x: w / 2, y: margin },
            { x: w - margin, y: margin },
            { x: margin, y: h - margin },
            { x: w / 2, y: h - margin },
            { x: w - margin, y: h - margin }
        ].map((p) => ({ ...p, radius: POCKET_RADIUS }));

    }

    /**
     * Applies a shot the client *claims* it took, then runs the
     * authoritative simulation forward until everything settles.
     *
     * @param {{angle:number, power:number, spin?:{topSpin?:number,
     *   backSpin?:number, sideSpin?:number}}} shot
     * @returns {{
     *   accepted: boolean,
     *   reason?: string,
     *   pottedNumbers: number[],
     *   scratched: boolean,
     *   ballStates: {number:number, x:number, y:number, active:boolean}[]
     * }}
     */
    applyShot(shot) {

        if (!this.cueBall.active) {

            return {
                accepted: false,
                reason: "Cue ball is not in play."
            };

        }

        const speed = this.cueBall.body.velocity.length();

        if (speed > 0.1) {

            return {
                accepted: false,
                reason: "Balls are still moving - shot rejected."
            };

        }

        const power = Math.min(
            Math.max(0, Number(shot.power) || 0),
            MAX_SHOT_POWER
        );

        const angle = Number(shot.angle) || 0;

        const direction = new Vector2(
            Math.cos(angle),
            Math.sin(angle)
        );

        this.cueBall.body.velocity =
            direction.multiply(power);

        const spin = shot.spin || {};

        this.cueBall.body.topSpin =
            Math.min(1, Math.max(0, spin.topSpin || 0));

        this.cueBall.body.backSpin =
            Math.min(1, Math.max(0, spin.backSpin || 0));

        this.cueBall.body.sideSpin =
            Math.min(1, Math.max(-1, spin.sideSpin || 0));

        const pottedNumbers = this._settle();

        const scratched = pottedNumbers.includes(0);

        return {
            accepted: true,
            pottedNumbers: pottedNumbers.filter((n) => n !== 0),
            scratched,
            ballStates: this._snapshotBalls()
        };

    }

    /**
     * Steps physics forward at a fixed timestep until every ball
     * is asleep (or a safety time limit is hit), applying pocket
     * detection each step. Returns the numbers of balls potted
     * during this shot (0 = cue ball / scratch).
     */
    _settle() {

        const potted = [];

        let elapsed = 0;

        while (elapsed < MAX_SETTLE_SECONDS) {

            this.world.step(FIXED_DELTA);

            for (const ball of this.balls) {

                if (!ball.active) continue;

                this.table.constrain(ball);

            }

            this._checkPockets(potted);

            elapsed += FIXED_DELTA;

            if (this._allAsleep()) break;

        }

        return potted;

    }

    _checkPockets(potted) {

        for (const ball of this.balls) {

            if (!ball.active) continue;

            for (const pocket of this.pockets) {

                const dx = ball.body.position.x - pocket.x;
                const dy = ball.body.position.y - pocket.y;

                const distance = Math.sqrt(
                    dx * dx + dy * dy
                );

                if (distance >= pocket.radius) continue;

                potted.push(ball.number);

                if (ball.isCueBall) {

                    // Scratch: respot rather than deactivate.
                    ball.body.position.x = 150;
                    ball.body.position.y = 300;
                    ball.body.velocity.set(0, 0);

                } else {

                    ball.active = false;
                    ball.body.velocity.set(0, 0);

                }

                break;

            }

        }

    }

    _allAsleep() {

        return this.balls.every(
            (ball) => !ball.active ||
                ball.body.velocity.lengthSquared() < 0.0001
        );

    }

    _snapshotBalls() {

        return this.balls.map((ball) => ({
            number: ball.number,
            x: ball.body.position.x,
            y: ball.body.position.y,
            active: ball.active
        }));

    }

}
