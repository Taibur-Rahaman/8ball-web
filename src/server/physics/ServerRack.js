import ServerBall from "./ServerBall.js";

/**
 * ServerRack
 * --------------------------------------------
 * Mirrors the layout math in game/RackGenerator.js and
 * scenes/BallDemoScene.js's cue ball placement, using
 * ServerBall instead of Ball so it can run without PixiJS.
 *
 * IMPORTANT: these coordinates are fixed/canonical, not tied to
 * any client's viewport size. The client currently builds its
 * table against `this.game.renderer.screen.width/height`, which
 * varies per device - see the note in MatchSimulation.js. Until
 * client and server agree on one canonical logical table space,
 * server validation is only meaningful in that shared space, not
 * in whatever pixel space a given client happens to be rendering.
 */
export default class ServerRack {

    static create(world) {

        const balls = [];

        const cueBall = new ServerBall(
            world,
            150,
            300,
            15,
            0
        );

        balls.push(cueBall);

        const radius = 15;
        const startX = 700;
        const startY = 300;
        const spacing = radius * 2 + 0.5;

        let index = 0;

        for (let row = 0; row < 5; row++) {

            for (let col = 0; col <= row; col++) {

                const x = startX + row * spacing;

                const y =
                    startY -
                    row * radius +
                    col * spacing;

                const ball = new ServerBall(
                    world,
                    x,
                    y,
                    radius,
                    index + 1
                );

                balls.push(ball);

                index++;

            }

        }

        return { balls, cueBall };

    }

}
