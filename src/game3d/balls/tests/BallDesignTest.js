// Ball design matched to the owner reference video (2026-12-24):
// glossy clearcoat highlight, white number disc printed on the
// ball so it rotates with the rigid body, vivid solids, stripes
// with ~21% white caps, underlined 6/9. Paint/material only.

import { readFileSync } from "node:fs";
import {
    BALL_COLORS,
    STRIPE_TOP,
    STRIPE_BOTTOM,
    NUMBER_DISC_RADIUS_FRACTION,
    getBallTexture
} from "../BallTextures.js";

const read = (rel) =>
    readFileSync(new URL(rel, import.meta.url), "utf8");
const textures = read("../BallTextures.js");
const poolBall = read("../PoolBall.js");
const rack = read("../PoolRack.js");
const replay = read("../../ui/Replay3DPlayer.js");

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else { failed += 1; console.log("  FAIL", label, detail ? `- ${detail}` : ""); }
}

// 1. Solids 1-8 exact vivid set; stripes 9-15 repeat 1-7.
const expected = {
    1: "#f6b81c", 2: "#1648c9", 3: "#df1b2d", 4: "#7b2ae0",
    5: "#f26a0a", 6: "#12b45e", 7: "#862233", 8: "#111111"
};
check("1 solids 1-8 are the reference colours",
    Object.entries(expected).every(([n, c]) => BALL_COLORS[n] === c),
    JSON.stringify(BALL_COLORS));
check("2 stripes 9-15 repeat solids 1-7 exactly",
    [9, 10, 11, 12, 13, 14, 15].every(
        (n) => BALL_COLORS[n] === BALL_COLORS[n - 8]));
check("3 rack fallback colours match texture colours",
    Object.entries(expected).every(([n, c]) =>
        rack.includes(`${n}: 0x${c.slice(1)}`)));

// 4. Stripe geometry: caps ~21% of diameter, band ~59%.
const cap = (1 - Math.cos(STRIPE_TOP * Math.PI)) / 2;
check("4 stripe white caps are ~21% of diameter",
    Math.abs(cap - 0.206) < 0.01 && STRIPE_BOTTOM === 1 - STRIPE_TOP,
    `cap=${cap.toFixed(3)} top=${STRIPE_TOP} bottom=${STRIPE_BOTTOM}`);

// 5. Disc size ~55% of diameter (Step488 bigger) and
// inside the stripe band.
const discAngle = NUMBER_DISC_RADIUS_FRACTION * Math.PI;
const discDiameter = Math.sin(discAngle); // fraction of ball diameter
check("5 number disc projects to ~55% of ball diameter",
    discDiameter > 0.52 && discDiameter < 0.57,
    discDiameter.toFixed(3));
check("6 disc stays inside the stripe band",
    Math.sin(discAngle) < Math.cos(STRIPE_TOP * Math.PI));

// 7. Step506 defect12: four discs at quarter turns on the
// equator, so a number faces the camera at any resting roll.
check("7 four number discs at quarter turns of the equator",
    textures.includes("[0, 0.25, 0.5, 0.75]") &&
    /drawNumberCircle\(ctx, WIDTH \* u, HEIGHT \* 0\.5/.test(textures));
check("8 disc is white with bold condensed numerals",
    /ctx\.fillStyle = "#ffffff"/.test(textures) &&
    /Barlow Condensed/.test(textures));
check("9 only 6 and 9 are underlined",
    /number === 6 \|\| number === 9/.test(textures));

// 10. Rotation: mesh quaternion copied from the rigid body.
check("10 ball mesh quaternion is copied from the physics body",
    /this\.mesh\.quaternion\.set\(r\.x, r\.y, r\.z, r\.w\)/.test(poolBall) &&
    /const r = this\.body\.rotation\(\)/.test(poolBall));

// 11. Gloss: tight clearcoat highlight on live and replay balls.
check("11 live ball is glossy clearcoat (roughness 0.045/0.03)",
    /MeshPhysicalMaterial/.test(poolBall) &&
    /roughness: 0\.045/.test(poolBall) &&
    /clearcoatRoughness: 0\.03/.test(poolBall) &&
    /clearcoat: qualityClearcoat\(\)/.test(poolBall));
check("12 replay ball uses the same glossy finish",
    /MeshPhysicalMaterial/.test(replay) &&
    /roughness: 0\.045/.test(replay) &&
    /clearcoat: 1/.test(replay));
check("13 replay disc rolls with travel (rotateOnWorldAxis)",
    /rotateOnWorldAxis\(axis, dist \/ BR\)/.test(replay));

// 14. Headless safety unchanged.
check("14 no texture is built where there is no screen",
    getBallTexture(8, false) === null);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
