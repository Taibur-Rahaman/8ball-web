// ============================================================
// PULL DOWN TO CHARGE, AND THE CUE DRAWS BACK WITH IT (2026-12-08)
// ============================================================
//
// A. the touch power control charges on a pull DOWN, fits the pull
//    on the screen, and is drawn top-down to match
// B. on a real headless table the cue moves back from the ball as
//    power is charged, to the stroke's own backswing distance, and
//    a release strikes from there without a second draw-back
// C. nothing is struck and no power is decided by any of it

import { readFileSync } from "node:fs";
import * as THREE from "three";

import GameplayScene from "../gameplay/GameplayScene.js";
import { CUE } from "../gameplay/CueController3D.js";

const power = readFileSync(new URL("../ui/AimPowerUI.js", import.meta.url), "utf8");
const scene = readFileSync(new URL("../gameplay/GameplayScene.js", import.meta.url), "utf8");
const theme = (await import("../ui/arenaTheme.js")).ARENA_THEME_CSS;

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
}
async function quietly(fn) {
    const log = console.log, warn = console.warn;
    console.log = () => {}; console.warn = () => {};
    try { return await fn(); } finally { console.log = log; console.warn = warn; }
}

console.log("\nA. the control\n");
check("A1 power is how far the thumb has gone DOWN from where it landed",
    // Step450 merge: 450B routes pull through localDeltaFor
    // (rotated-app local axes); delta.y is still thumb-down.
    /localDeltaFor\(this\.root,/.test(power) &&
    /\(Number\(clientY\) \|\| 0\) - this\._startY\)/.test(power) &&
    /: delta\.y \/ travel;/.test(power) &&
    !/\(this\._startY - clientY\) \/ travel/.test(power));
check("A2 the pull is fitted between the thumb and the foot of the screen",
    /const room = screen - PULL_BOTTOM_MARGIN - this\._startY;/.test(power) &&
    /travel = Math\.max\(PULL_TRAVEL_FLOOR, Math\.min\(travel, room\)\);/.test(power));
check("A3 the thumb's landing point is known before the travel is worked out",
    power.indexOf("this._startY = event.clientY;") < power.indexOf("this._travel = this._fullTravel();") &&
    power.indexOf("this._startY = event.clientY;") > 0);
const block = theme.slice(theme.indexOf("POWER: PULL DOWN TO CHARGE"));
check("A4 the fill grows from the top", /\.p3d-power--interactive \.p3d-power__fill \{\s*top: 0; bottom: auto;/.test(block) && /background-position: top;/.test(block));
check("A5 the grip rests at the top and goes down with the power", /top: calc\(5px \+ var\(--p, 0\) \* \(100% - 28px\)\);/.test(block));
check("A6 the hint arrows point down", /transform: rotate\(225deg\);/.test(block));
check("A7 only the touch control is turned round", !/^\.p3d-power__fill \{[^}]*top: 0/m.test(block) && (block.match(/\.p3d-power--interactive/g) || []).length >= 6);

console.log("\nB. the cue on the table\n");
{
    const g = await quietly(() => GameplayScene.create({ scene: new THREE.Scene() }));
    await quietly(() => g.resetGame());
    const settle = (n = 30) => { for (let i = 0; i < n; i += 1) { g.cue.update(1 / 60); g._chargeCue(1 / 60); } };
    const backswing = (p) => CUE.CUE_STRIKE_DISTANCE + CUE.CUE_PULLBACK_DISTANCE * (0.25 + 0.75 * p);

    settle();
    const rest = g.cue.offset;
    check("B1 at rest the cue sits at the ball", Math.abs(rest - CUE.CUE_STRIKE_DISTANCE) < 0.01, String(rest));

    g.turn.beginPowering();
    g.shot.setPower(0.5);
    settle();
    const half = g.cue.offset;
    check("B2 charging to half power draws it back to the backswing for half power", Math.abs(half - backswing(0.5)) < 0.01, `${half} vs ${backswing(0.5)}`);

    g.shot.setPower(1);
    settle();
    const full = g.cue.offset;
    check("B3 full power draws it back further, to the full backswing", full > half + 0.2 && Math.abs(full - backswing(1)) < 0.01, `${full}`);

    g.shot.setPower(0.02);
    settle();
    check("B4 a thumb that has barely moved barely moves the cue", g.cue.offset < 0.12, String(g.cue.offset));

    g.shot.setPower(0);
    g.turn.cancelPowering();
    settle(60);
    check("B5 cancelling lets it come back to the ball", Math.abs(g.cue.offset - CUE.CUE_STRIKE_DISTANCE) < 0.01 && g._cueCharged === false, String(g.cue.offset));

    g.turn.beginPowering();
    g.shot.setPower(0.6);
    settle();
    const charged = g.cue.offset;
    const shot = g.takeShot();
    g.cue.update(1 / 60);
    check("B6 release starts the stroke", shot === true && g.cue.isStroking());
    check("B7 from where the cue already is: no jump to the ball and back", Math.abs(g.cue.offset - charged) < 0.02 && g.cue.phase !== "PULLING", `${g.cue.phase} ${g.cue.offset} vs ${charged}`);
    let contact = false;
    for (let i = 0; i < 60 && !contact; i += 1) { g.cue.update(1 / 60); contact = g.cue.contactFrame; }
    check("B8 and it goes forward to strike", contact === true);
}

console.log("\nC. looks only\n");
const charge = scene.slice(scene.indexOf("    _chargeCue(delta) {"), scene.indexOf("May the LOCAL player pick the cue ball up for the break?"));
check("C1 charging the cue sets no power and takes no shot", !/setPower\(|takeShot|startStroke|executeShot|applyImpulse/.test(charge));
check("C2 it runs only for the local player's own charge", /this\._humanMayAct\(\)/.test(charge) && /SHOT_STATE\.POWERING/.test(charge));
check("C3 the strike is still the controller's, at the power it was given",
    /this\.cue\.startStroke\(this\.shot\.getPower\(\)\);/.test(scene));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
