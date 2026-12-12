import { Text } from "pixi.js";
import Scene from "../engine/Scene.js";

export default class BootScene extends Scene {

    constructor(game) {
        super(game);

        this.title = null;
    }

    async preload() {
        // Future asset loading will go here.
    }

    async create() {

        this.title = new Text({
            text: "8Ball Pro",
            style: {
                fill: 0xffffff,
                fontSize: 48,
                fontWeight: "bold"
            }
        });

        this.title.anchor.set(0.5);

        this.title.x = this.game.renderer.screen.width / 2;
        this.title.y = this.game.renderer.screen.height / 2;

        this.addChild(this.title);

        console.log("Boot Scene Loaded");
    }

    update() {

    if (this.game.input.isPointerDown()) {

        const p = this.game.input.getPointerPosition();

        console.clear();

        console.log("Pointer");

        console.log(p);

        console.log("");

        console.log("FPS");

        console.log(this.game.time.fps);

        }
    
    }
 

    destroyScene() {
        super.destroyScene();
    }

}