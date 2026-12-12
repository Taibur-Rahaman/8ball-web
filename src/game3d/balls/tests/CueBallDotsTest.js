// The cue ball carries one red dot so its spin can be seen (2026-12-08).
// Paint only: this reads how the texture is drawn and checks that
// the ball's size, colour constant and physics were left alone.

import { readFileSync } from "node:fs";
import { CUE_BALL_COLOR, CUE_DOT_COLOR, CUE_DOT_ANGLE, getBallTexture } from "../BallTextures.js";

const src = readFileSync(new URL("../BallTextures.js", import.meta.url), "utf8");
const cue = src.slice(src.indexOf("if (number === 0) {"), src.indexOf("if (striped) {"));

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else { failed += 1; console.log("  FAIL", label, detail ? `- ${detail}` : ""); }
}

check("1 the ball is still white underneath", CUE_BALL_COLOR === "#f7f4ea" && /ctx\.fillStyle = CUE_BALL_COLOR;\s*ctx\.fillRect\(0, 0, WIDTH, HEIGHT\);/.test(cue));
check("2 the dot is red", /^#c[0-9a-f]1?[0-9a-f]{3,4}$/i.test(CUE_DOT_COLOR) && /ctx\.fillStyle = CUE_DOT_COLOR;/.test(cue), CUE_DOT_COLOR);
check("3 exactly one dot, on top (a full-width band along the map's top edge)",
    (cue.match(/ctx\.fillRect\(/g) || []).length === 2 && /ctx\.fillRect\(0, 0, WIDTH, reach\);/.test(cue));
check("4 none underneath and none round the middle", !/HEIGHT - reach/.test(cue) && !/ctx\.arc\(/.test(cue) && !/for \(let k/.test(cue));
check("5 big enough to see on a phone, small enough to leave the ball white", CUE_DOT_ANGLE >= 0.3 && CUE_DOT_ANGLE <= 0.6, String(CUE_DOT_ANGLE));
check("6 no texture is built where there is no screen (the server)", getBallTexture(0, false) === null);
check("7 nothing about the physics is in this file", !/RAPIER|collider|restitution|friction|mass/i.test(src));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
