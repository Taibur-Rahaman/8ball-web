// The cue's look (ui/CueSkin.js): a skin over CueController3D's
// stick. Looks only - the controller is not edited and the tip stays
// where it was.
//
// Run: node src/game3d/ui/tests/CueSkinTest.js

import { readFileSync } from "node:fs";
import * as THREE from "three";

import CueController3D, { CUE } from "../../gameplay/CueController3D.js";
import CueSkin, {
    CUE_SECTIONS, CUE_SKIN_THICKNESS, paintCueTexture
} from "../CueSkin.js";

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

console.log("\nTHE CUE'S LOOK\n");

const radii = {
    butt: CUE.BUTT_RADIUS, grip: CUE.GRIP_RADIUS,
    shaft: CUE.SHAFT_RADIUS, ferrule: CUE.FERRULE_RADIUS
};

{
    const scene = new THREE.Scene();
    const cue = new CueController3D(scene);
    const own = cue.group.children.slice();

    const skin = new CueSkin(cue, { length: CUE.LENGTH, radii, document: null });

    check("A1 the skin adds one mesh to the cue's own group, so it moves with every aim and stroke",
        cue.group.children.length === own.length + 1 &&
        skin.mesh.parent === cue.group && skin.mesh.name === "cue-skin");

    check("A2 the controller's plain stick is hidden, not removed (the controller still owns it)",
        own.every((m) => m.visible === false && m.parent === cue.group));

    skin.mesh.geometry.computeBoundingBox();
    const box = skin.mesh.geometry.boundingBox;

    check("A3 the tip ends exactly where the controller's did: the gap to the ball is unchanged",
        Math.abs(box.max.y - CUE.LENGTH) < 1e-5 && Math.abs(box.min.y) < 1e-5,
        `${box.min.y} .. ${box.max.y}`);

    check("A4 it is a little thicker, never thicker than the butt times the set amount",
        Math.abs(box.max.x - CUE.BUTT_RADIUS * CUE_SKIN_THICKNESS) < 1e-6 &&
        CUE_SKIN_THICKNESS > 1 && CUE_SKIN_THICKNESS <= 1.5, String(box.max.x));

    // The texture maps straight along the stick: v is the height.
    const pos = skin.mesh.geometry.attributes.position;
    const uv = skin.mesh.geometry.attributes.uv;
    let worst = 0;
    for (let i = 0; i < pos.count; i += 1) {
        worst = Math.max(worst, Math.abs(uv.getY(i) - pos.getY(i) / CUE.LENGTH));
    }
    check("A5 the painted sections sit where they are meant to along the stick",
        worst < 1e-6, String(worst));

    check("A6 it casts a shadow like the stick it replaces", skin.mesh.castShadow === true);

    check("A7 with no DOM it still draws, in plain maple (no texture)",
        skin.texture === null && skin.mesh.material.map === null &&
        paintCueTexture(null) === null);

    skin.dispose();
    check("A8 taking it off puts the controller's stick back",
        cue.group.children.length === own.length && own.every((m) => m.visible === true));
}

{
    const s = CUE_SECTIONS;
    const order = [0, s.CAP, s.BUTT_RING, s.SLEEVE_END, s.SLEEVE_RING, s.WRAP_END,
        s.WRAP_RING, s.POINTS_END, s.JOINT_END, s.FERRULE, s.TIP, 1];
    check("B1 the sections run in order from the butt cap to the tip",
        order.every((v, i) => i === 0 || v > order[i - 1]));

    // A canvas that records what was painted.
    const record = () => {
        const fills = [];
        const doc = { createElement: () => ({ width: 0, height: 0, getContext: () => ({
            set fillStyle(v) { this._f = v; }, get fillStyle() { return this._f; },
            globalAlpha: 1, fillRect(x, y, w, h) { fills.push([this._f, y, h]); },
            beginPath() {}, moveTo() {}, lineTo() {}, bezierCurveTo() { fills.push(["curve"]); },
            closePath() {}, fill() { fills.push([this._f, "shape"]); },
            createLinearGradient() { return { addColorStop() {} }; }
        }) }) };
        return { fills, doc };
    };

    const plain = record();
    const canvas = paintCueTexture(plain.doc);
    const colors = new Set(plain.fills.map((f) => f[0]));
    check("B2 the painting has the maple shaft, the ivory ferrule, the blue tip, the black wrap, gold, lime and pearl",
        canvas && ["#ecd2a0", "#f6f2e6", "#3d6fb0", "#101112", "#d9b24a", "#c6ff5a", "#f8f6ef"].every((c) => colors.has(c)),
        [...colors].join(" "));
    // per quarter turn: a short and a long point of four veneers, a
    // pearl spear, a notched diamond with its pearl heart, and a
    // small pearl between; each shape is drawn three times to wrap
    const shapes = plain.fills.filter((f) => f[1] === "shape").length;
    check("B3 eight points in four veneers, pearl spears, four notched diamonds and four small pearls",
        shapes === 4 * 3 * (4 + 4 + 2 + 2 + 2 + 2), String(shapes));
    const second = record();
    paintCueTexture(second.doc);
    check("B4 the wood has grain: hundreds of streaks, the same every time",
        plain.fills.length > 600 &&
        JSON.stringify(second.fills) === JSON.stringify(plain.fills), String(plain.fills.length));

    const { cuePalette, cueStyle } = await import("../cuePalettes.js");
    const flame = record();
    paintCueTexture(flame.doc, cuePalette("crimson"), cueStyle("crimson"));
    const carbon = record();
    paintCueTexture(carbon.doc, cuePalette("neon"), cueStyle("neon"));
    check("B5 Crimson's points are flames, and only a flame cue curves",
        flame.fills.some((f) => f[0] === "curve") && !plain.fills.some((f) => f[0] === "curve") &&
        !carbon.fills.some((f) => f[0] === "curve"));

    // a canvas with no gradients or curves still gets a cue
    const bare = { createElement: () => ({ getContext: () => ({
        fillStyle: "", globalAlpha: 1, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}
    }) }) };
    let threw = false;
    try {
        paintCueTexture(bare, cuePalette("crimson"), cueStyle("crimson"));
    } catch { threw = true; }
    check("B6 a canvas without gradients or curves is painted all the same", !threw);
}

{
    const main = readFileSync(new URL("../../main3d.js", import.meta.url), "utf8");
    const skinSrc = readFileSync(new URL("../CueSkin.js", import.meta.url), "utf8");
    check("C1 the game puts the skin on in a try/catch: a failure leaves the plain stick",
        /try \{\s*(cueSkin = )?new CueSkin\(gameplay\.cue,[\s\S]{0,500}?\} catch/.test(main));
    check("C2 the skin never imports the controller (it stays outside the physics digest's scope)",
        !/from "\.\.\/gameplay\//.test(skinSrc));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
