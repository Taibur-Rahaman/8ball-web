// ============================================================
// THE TABLE FILLS A PHONE HELD UPRIGHT (2026-12-07)
// ============================================================
//
// The owner, on an iPhone: an empty strip down the table's left
// side and another under it. The table now runs from 8px off the
// left edge to the controls' column and down to 8px off the bottom,
// and the room it does not need goes beside the controls or above
// it (camera/hudSafeArea.js, GameplayCamera alignX/alignY).
//
// Measured on the real GameplayCamera: the table's outer corners
// are projected through the camera, as main3d frames it, and their
// pixels checked.
//
// Run: node src/game3d/tests/TableFillTest.js

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";

import GameplayCamera from "../camera/GameplayCamera.js";
import { CAMERA_SETTINGS, CameraModes } from "../camera/CameraModes.js";
import { hudSafeArea, PORTRAIT_INSETS, readDeviceInsets } from "../camera/hudSafeArea.js";
import { TABLE } from "../table/PoolTable.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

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

console.log("\nTHE TABLE FILLS A PHONE HELD UPRIGHT\n");

// ============================================================
console.log("  -- A. the insets --");
// ============================================================

{
    const phone = hudSafeArea(393, 674);
    check("A1 portrait: under the compact top bar, the controls' column on the right, 8px left and bottom",
        phone.top === 119 && phone.right === 66 && phone.bottom === 4 && phone.left === 4,
        JSON.stringify(phone));
    check("A2 and the spare room goes beside the controls and above the table, never left or under",
        phone.alignX === 0 && phone.alignY === 1);

    const notched = hudSafeArea(393, 852, { top: 59, bottom: 34 });
    check("A3 an installed app under a notch: the table moves down with the HUD and stays off the home bar",
        notched.top === PORTRAIT_INSETS.top + 59 - 6 && notched.bottom === 4 + 34,
        JSON.stringify(notched));

    check("A4 a desktop or tablet in landscape is as it was",
        JSON.stringify(hudSafeArea(900, 560)) === JSON.stringify({ top: 0, right: 64, bottom: 16, left: 64 }) &&
        JSON.stringify(hudSafeArea(1280, 720)) === JSON.stringify({ top: 104, right: 84, bottom: 28, left: 84 }));

    // A phone held sideways (2026-12-08): a column of controls each side.
    const side = hudSafeArea(844, 390);
    check("A4b a phone held sideways keeps a 96px column each side, and asks for the table edge to edge",
        side.left === 96 && side.right === 96 && side.top === 6 && side.bottom === 6 && side.tight === true,
        JSON.stringify(side));
    const notchedSide = hudSafeArea(844, 390, { left: 47, right: 47, bottom: 21 });
    check("A4c with a notch at the side the columns move in with it",
        notchedSide.left === 96 + 41 && notchedSide.right === 96 + 41 && notchedSide.bottom === 27,
        JSON.stringify(notchedSide));

    check("A5 with no DOM the device has no insets", JSON.stringify(readDeviceInsets(null)) ===
        JSON.stringify({ top: 0, right: 0, bottom: 0, left: 0 }));
}

// ============================================================
console.log("\n  -- B. where the table lands, through the real camera --");
// ============================================================

/** The table's outer timber corners in screen pixels, framed as main3d frames it. */
function frame(width, height, insets) {

    const camera = new THREE.PerspectiveCamera(45, width / height, 1, 300);
    const gc = new GameplayCamera(camera);
    gc.setAspect(width / height);
    gc.setSafeArea(insets, width, height);

    const settings = CAMERA_SETTINGS[CameraModes.TOP_DOWN];
    camera.fov = settings.fov;
    camera.position.set(0, gc._fitDistance(settings.fov) * settings.distanceScale, 0);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);

    // The timber runs 0.6 past the cushion nose (GameplayCamera).
    const halfW = TABLE.PLAY_WIDTH / 2 + TABLE.RAIL_WIDTH + 0.1;
    const halfL = TABLE.PLAY_LENGTH / 2 + TABLE.RAIL_WIDTH + 0.1;
    const xs = [];
    const ys = [];
    for (const x of [-halfW, halfW]) {
        for (const z of [-halfL, halfL]) {
            const p = new THREE.Vector3(x, 0, z).project(camera);
            xs.push((p.x + 1) / 2 * width);
            ys.push((1 - p.y) / 2 * height);
        }
    }
    return {
        left: Math.min(...xs), right: Math.max(...xs),
        top: Math.min(...ys), bottom: Math.max(...ys)
    };
}

{
    // The owner's phone in Chrome: 393 x 674 CSS px of page.
    const now = frame(393, 674, hudSafeArea(393, 674));
    const before = frame(393, 674, { top: 150, right: 48, bottom: 70, left: 8 });
    const f = (b) => `left ${b.left.toFixed(1)} right ${b.right.toFixed(1)} top ${b.top.toFixed(1)} bottom ${b.bottom.toFixed(1)}`;

    check("B1 before: the gaps the owner saw - over 30px to the left, 70px under",
        before.left > 30 && 674 - before.bottom > 70, f(before));
    check("B2 now the table starts at the left inset (no strip to its left)",
        now.left >= 4 - 0.5 && now.left <= 8, f(now));
    check("B3 and reaches the bottom inset (no strip under it)",
        now.bottom <= 674 - 4 + 0.5 && now.bottom >= 674 - 10, f(now));
    check("B4 it stays clear of the controls' column and the EXIT row",
        now.right <= 393 - 66 + 0.5 && now.top >= 119 - 0.5, f(now));
    check("B5 and it is at least 12% bigger",
        (now.bottom - now.top) / (before.bottom - before.top) > 1.12,
        ((now.bottom - now.top) / (before.bottom - before.top)).toFixed(3));

    // A taller phone has room to spare up and down: it goes above.
    const tall = frame(412, 860, hudSafeArea(412, 860));
    check("B6 a taller phone: still on the left and bottom insets, the spare height above",
        tall.left <= 8 && tall.bottom >= 860 - 10 && tall.top > 119, f(tall));

    // Without alignX/alignY nothing moves: landscape and every other
    // caller are framed exactly as before.
    const centred = frame(393, 674, { top: 150, right: 48, bottom: 70, left: 8 });
    const middle = (centred.left + centred.right) / 2;
    check("B7 no alignment given: centred in its space, as before",
        Math.abs(middle - (8 + (393 - 48)) / 2) < 0.5, middle.toFixed(2));
}

{
    // Sideways at 844 x 390: the table between the two columns.
    const box = frame(844, 390, hudSafeArea(844, 390));
    const loose = frame(844, 390, { top: 6, right: 96, bottom: 6, left: 96 });
    check("B8 sideways the table stays between the columns and on the screen",
        box.left >= 96 - 0.5 && box.right <= 844 - 96 + 0.5 && box.top >= 6 - 0.5 && box.bottom <= 390 - 6 + 0.5,
        `left ${box.left.toFixed(1)} right ${box.right.toFixed(1)} top ${box.top.toFixed(1)} bottom ${box.bottom.toFixed(1)}`);
    check("B9 and fills its space: bigger than with the desktop's air round it",
        (box.right - box.left) > (loose.right - loose.left) * 1.08,
        `${(box.right - box.left).toFixed(1)} vs ${(loose.right - loose.left).toFixed(1)}`);
}

// ============================================================
console.log("\n  -- C. the wiring --");
// ============================================================

{
    const main = fs.readFileSync(path.join(ROOT, "src/game3d/main3d.js"), "utf8");
    // RE-BASELINED 2026-12-15 (Wave 3, section 2): the call
    // gains the forced presentation orientation as its last
    // argument; insets still come from the device.
    check("C1 main3d frames the table with these insets and the device's own",
        /tableSafeArea\(width, height, readDeviceInsets\(document\),\s*orientation\)/.test(main) &&
        !/top: 150, right: 48, bottom: 70, left: 8/.test(main));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);
