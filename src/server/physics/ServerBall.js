import Rigidbody from "../../physics/Rigidbody.js";
import CircleCollider from "../../physics/CircleCollider.js";
import { BALL } from "../../physics/Materials.js";
import Vector2 from "../../math/Vector2.js";

/**
 * ServerBall
 * --------------------------------------------
 * Headless equivalent of client/game/Ball.js - same physics
 * (Rigidbody + CircleCollider), no PixiJS sprite/rendering.
 * This is what lets the server run the *same* simulation the
 * client runs, rather than an approximation of it.
 */
export default class ServerBall {

    constructor(world, x, y, radius = 15, number = 0) {

        this.number = number;
        this.radius = radius;
        this.isCueBall = number === 0;
        this.active = true;

        this.type = "solid";

        if (number >= 9 && number <= 15) {
            this.type = "stripe";
        }

        if (number === 8) {
            this.type = "black";
        }

        this.body = new Rigidbody({
            position: new Vector2(x, y),
            velocity: Vector2.zero(),
            mass: 1,
            material: BALL
        });

        this.collider = new CircleCollider(radius);

        world.addBody(this.body, this.collider);

    }

}
