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
// RE-BASELINED 2026-12-23 (Step 334, FinalMatch same-to-same):
// the board now sits BETWEEN the FinalMatch HUD rows, never under
// them - portrait insets {top:187,right:76,bottom:97,left:10}
// (cards + EXIT/chat row above, right rail, preset/SHOOT row +
// called strip below), phone-landscape {top:56,right:122,
// bottom:8,left:122}, wide {72,116,72,116} / {64,106,64,106}.
// alignY is 0.5 (centred in the band), not 1 (standing on the
// bottom edge): the bottom row is HUD now, so spare height splits
// above/below instead of pooling above. Expected values below
// moved to that spec; tolerances and assertion shapes unchanged.
// The old "12% bigger than before" pin (B5) is replaced by a
// fill-of-band pin: the table is deliberately SMALLER than the
// pre-334 board because the HUD rows own their strips.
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
    check("A1 portrait: FinalMatch insets - cards+EXIT row above, right rail, preset/SHOOT row below",
        phone.top === 118 && phone.right === 24 && phone.bottom === 74 && phone.left === 8,
        JSON.stringify(phone));
    check("A2 and the spare room goes beside the controls, split above/below the table in its band",
        phone.alignX === 0 && phone.alignY === 0.5);

    const notched = hudSafeArea(393, 852, { top: 59, bottom: 34 });
    // Step427A budgeting: insets capped inside the reserves
    // (top +14, bottom +8) so the table keeps its fill.
    check("A3 notch insets budgeted inside reserves (Step427A)",
        notched.top === PORTRAIT_INSETS.top + 14 && notched.bottom === 74 + 8,
        JSON.stringify(notched));

    check("A4 a desktop or tablet in landscape keeps the Step 334 wide insets",
        JSON.stringify(hudSafeArea(900, 560)) === JSON.stringify({ top: 64, right: 106, bottom: 64, left: 106 }) &&
        JSON.stringify(hudSafeArea(1280, 720)) === JSON.stringify({ top: 72, right: 116, bottom: 72, left: 116 }));

    // A phone held sideways (2026-12-08): a column of controls each side.
    const side = hudSafeArea(844, 390);
    check("A4b a phone held sideways keeps a 122px column each side under the 56px top row, table edge to edge",
        side.left === 84 && side.right === 84 && side.top === 36 && side.bottom === 4 && side.tight === true,
        JSON.stringify(side));
    const notchedSide = hudSafeArea(844, 390, { left: 47, right: 47, bottom: 21 });
    // Step427A: side extra capped at 30, home bar budgeted to 0.
    check("A4c side notch budgeted: columns +30, bottom stays 4",
        notchedSide.left === 84 + 30 && notchedSide.right === 84 + 30 && notchedSide.bottom === 4,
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

    // Step412: exact-fit camera (margin = timber, no 2% spare)
    // fills even the old insets to their bottom edge.
    check("B1 before: old insets, table now fills to their bottom edge",
        before.left > 30 && Math.abs(674 - before.bottom - 70) < 0.5, f(before));
    check("B2 now the table starts at the left inset (no strip to its left)",
        now.left >= 8 - 0.5 && now.left <= 12, f(now));
    check("B3 and ends at the bottom row's edge, spare height split (alignY 0.5)",
        now.bottom <= 674 - 74 + 0.5 && now.bottom >= 674 - 74 - 6, f(now));
    check("B4 it stays clear of the right rail and the cards/EXIT rows",
        now.right <= 393 - 24 + 0.5 && now.top >= 118 - 0.5, f(now));
    // Step 334: smaller than the pre-334 board by design (the HUD
    // rows own their strips); pin that it still fills its band.
    check("B5 and it fills at least 96% of its band's height",
        (now.bottom - now.top) / (674 - 118 - 74) > 0.96 &&
        (now.bottom - now.top) / (674 - 118 - 74) <= 1.01,
        ((now.bottom - now.top) / (674 - 118 - 74)).toFixed(3));

    // A taller phone has room to spare up and down: it goes above.
    const tall = frame(412, 860, hudSafeArea(412, 860));
    check("B6 a taller phone: still on the left inset, centred in its band, clear of both HUD rows",
        tall.left <= 12 && tall.bottom >= 860 - 74 - 10 && tall.bottom <= 860 - 74 + 0.5 && tall.top >= 118, f(tall));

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
    const loose = frame(844, 390, { top: 36, right: 84, bottom: 4, left: 84 });
    check("B8 sideways the table stays between the columns and under the top row",
        box.left >= 84 - 0.5 && box.right <= 844 - 84 + 0.5 && box.top >= 36 - 0.5 && box.bottom <= 390 - 4 + 0.5,
        `left ${box.left.toFixed(1)} right ${box.right.toFixed(1)} top ${box.top.toFixed(1)} bottom ${box.bottom.toFixed(1)}`);
    // Step412: wide margin is exact-fit too, so tight and loose
    // frames agree; the table fills the slot either way.
    check("B9 and fills its space exactly (tight == loose since Step412)",
        Math.abs((box.right - box.left) - (loose.right - loose.left)) < 0.5 &&
        (box.bottom - box.top) > 325,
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
