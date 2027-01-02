// Step500 gameplay sound/trough/spin/power:
//  - pocket sound+haptic at DROP START, cue ball (scratch)
//    included, never twice when the ball lands in `pocketed`
//  - power meter: a second finger cannot restart a charge
//  - spin disc: a tap puts the tip where it lands (the row of
//    buttons it opened is out since 2 Jan 2027); what trembles
//    within the tap slop is no drag
//  - trough outer edge stays inside the camera fitted extent
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import ImpactListener from "../../audio/ImpactListener.js";
import GameplayCamera from "../../camera/GameplayCamera.js";
import { RACK_ROOM } from "../../camera/phoneFit.js";
import { BALL_RETURN as C } from "../../balls/BallReturn.js";
import { TABLE, TABLE_VISUAL } from "../../table/PoolTable.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
let pass = 0, fail = 0;
const ok = (n, c, d = "") => c ? pass++ : (fail++, console.log("FAIL", n, d));

const ball = (number, speed = 6) => ({
    number,
    body: {},
    getPosition: () => ({ x: 0, z: 0 }),
    getVelocity: () => ({ x: speed, z: 0 })
});

// ---- scratch heard once, at drop start ----
{
    const sounds = [], buzz = [];
    const listener = new ImpactListener({
        sound: {
            pocket: () => sounds.push("pocket"),
            strike: () => sounds.push("strike"),
            clack: () => sounds.push("clack"),
            cushion: () => sounds.push("cushion")
        },
        haptics: { pocket: (scratch) => buzz.push(scratch), strike() {} }
    });
    const cue = ball(0);
    const scene = {
        balls: [cue],
        pockets: { pocketed: new Set(), animating: new Map() }
    };
    listener.update(scene); // learn cue at speed (strike from rest)
    sounds.length = 0; buzz.length = 0;
    scene.pockets.animating.set(cue, {});
    listener.update(scene);
    ok("scratch pocket sound at drop start",
        sounds.join(",") === "pocket", sounds.join(","));
    ok("scratch haptic double-buzz flag", buzz.join(",") === "true");
    listener.update(scene); // still dropping: no repeat
    ok("no repeat while dropping", sounds.length === 1);
    scene.pockets.animating.delete(cue); // respotted, back in play
    cue.getVelocity = () => ({ x: 0, z: 0 });
    listener.update(scene);
    scene.pockets.animating.set(cue, {}); // scratches again
    listener.update(scene);
    ok("second scratch heard again",
        sounds.filter((s) => s === "pocket").length === 2);
}

// ---- object ball: drop start once, landing silent ----
{
    const sounds = [];
    const listener = new ImpactListener({
        sound: {
            pocket: () => sounds.push("pocket"),
            strike() {}, clack() {}, cushion() {}
        }
    });
    const obj = ball(7);
    const scene = {
        balls: [obj],
        pockets: { pocketed: new Set(), animating: new Map() }
    };
    listener.update(scene);
    scene.pockets.animating.set(obj, {});
    listener.update(scene);
    scene.pockets.animating.delete(obj);
    scene.pockets.pocketed.add(obj);
    listener.update(scene);
    listener.update(scene);
    ok("object pot heard once, at drop start not landing",
        sounds.join(",") === "pocket", sounds.join(","));
}

// ---- power second-finger guard + spin tap (source pins) ----
{
    const power = read("src/game3d/ui/AimPowerUI.js");
    ok("power second finger cannot restart charge",
        /Step500: a second finger/.test(power) &&
        /event\.pointerId !== this\._pointerId\) \{\s*return;/.test(power));
    const spin = read("src/game3d/ui/CueBallEnglishUI.js");
    ok("spin press sets the tip where the ball is pressed",
        /_onDown\(event\) \{[\s\S]*?this\.setTip\(at\.x, at\.y\);[\s\S]*?_onMove\(event\)/.test(spin));
    ok("spin press that only trembles is no drag",
        /!this\._moved && Math\.hypot\([\s\S]{0,120}< TAP_SLOP/.test(spin));
}

// ---- trough inside fitted extent, both orientations ----
{
    // Trough outer edge (hood wall) past the table centre.
    const troughOuter = TABLE.PLAY_LENGTH / 2 + TABLE.RAIL_WIDTH +
        TABLE_VISUAL.FRAME_WIDTH + C.END_OUT + C.CHANNEL_HALF + 0.03;
    for (const portrait of [false, true]) {
        const cam = new THREE.PerspectiveCamera(45, portrait ? 0.5 : 2, 1, 300);
        const gc = new GameplayCamera(cam);
        gc.setAspect(portrait ? 0.5 : 2);
        gc.setSafeArea({ top: 10, bottom: 10, left: 10, right: 10 }, 400, 800);
        const along = portrait ? gc._extents().vertical : gc._extents().horizontal;
        // Extent centre shifts RACK_ROOM/2 toward the trough.
        const covered = along / 2 + RACK_ROOM / 2;
        ok(`trough covered portrait=${portrait}`,
            covered >= troughOuter - 1e-9,
            `${covered} vs ${troughOuter}`);
        // Head end still covered too.
        const head = TABLE.PLAY_LENGTH / 2 + TABLE.RAIL_WIDTH +
            TABLE_VISUAL.FRAME_WIDTH;
        ok(`head end covered portrait=${portrait}`,
            along / 2 - RACK_ROOM / 2 >= head - 1e-9,
            `${along / 2 - RACK_ROOM / 2} vs ${head}`);
    }
}

console.log(`Step500GameplaySoundSpinPower ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
