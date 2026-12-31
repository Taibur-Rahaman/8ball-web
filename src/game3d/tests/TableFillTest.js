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
// RE-BASELINED Step446 (Sir, 27 Dec 2026): panel never overlaps
// the board. Portrait top108 bottom42 left4 right=
// clamp(54,15%w,64)+6 (420->69 board 347x624.6@4,176.7;
// 390->64.5 board 321.5x578.7; 360->60 board 296x532.8);
// landscape phone top54 (heading) bottom60 (horizontal panel)
// sides6 (912 board 550.8x306@180.6,54; 844 496.8x276@173.6,54).
// Max board inside that band, zero overlap reserves.
//
// RE-BASELINED Step448 (Sir 27 Dec 23:12, Claude FinalMatch):
// portrait top156 (short 140) bottom58 (short 54) left8 right58
// slim rail; landscape top56 bottom6 sides62 slim columns.
//
// RE-BASELINED 31 December: the room round the table comes from
// camera/phoneFit.js. It works out the biggest table a page can hold
// at its true shape (6 x 10.8 with its rails), with the wire rack for
// potted balls at its end, and leaves the buttons a column of 54px
// upright or a panel on each side when the phone is turned. The
// checks below hold that rule on a row of real page sizes instead of
// one set of pixels.
 // Run: node src/game3d/tests/TableFillTest.js

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";

import GameplayCamera from "../camera/GameplayCamera.js";
import { CAMERA_SETTINGS, CameraModes } from "../camera/CameraModes.js";
import { hudSafeArea, readDeviceInsets } from "../camera/hudSafeArea.js";
import { isPhonePage, RACK_ROOM } from "../camera/phoneFit.js";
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
    check("A1 iPhone in Safari: EXIT and chat stand in the column, the table starts right under the cards",
        phone.mode === "tight" && phone.top === 48 && phone.left === 2 &&
        phone.right >= 54 && phone.right <= 54 + 24 && phone.bottom === 2,
        JSON.stringify(phone));
    check("A2 what is left over is shared, and the table fills its room to the edge",
        phone.alignX === 0.5 && phone.alignY === 0.5 && phone.tight === true);

    const notched = hudSafeArea(393, 852, { top: 59, bottom: 34 });
    check("A3 from the Home Screen: clear of the clock (59) and the home bar (14)",
        notched.mode === "short" && notched.top === 59 + 84 &&
        notched.bottom === 14 + 48 && notched.right === 54 && notched.left === 2,
        JSON.stringify(notched));

    const wide = { top: 104, right: 120, bottom: 66, left: 120, alignX: 0.5, alignY: 0.5, tight: false };
    check("A4 computers and sideways tablets: cards above, a strip of buttons on both sides",
        [[900, 560], [1280, 720], [1180, 820], [1920, 1080]].every(([w, h]) =>
            JSON.stringify(hudSafeArea(w, h)) === JSON.stringify(wide)));

    // A phone held sideways: the cards beside the table, which gets
    // the page's whole height wherever the width allows it.
    const side = hudSafeArea(844, 390);
    check("A4b sideways 844x390: the whole height, the same panel left and right",
        side.mode === "beside" && side.top === 2 && side.bottom === 2 &&
        side.left === side.right && side.left >= 56,
        JSON.stringify(side));
    const notchedSide = hudSafeArea(844, 390, { left: 47, right: 47, bottom: 21 });
    check("A4c sideways with a notch: both panels start beside it",
        notchedSide.left >= 47 + 56 && notchedSide.right >= 47 + 56 &&
        notchedSide.top === 2 && notchedSide.bottom === 2,
        JSON.stringify(notchedSide));
    check("A4d old 16:9 phones keep the cards above the table",
        hudSafeArea(667, 375).mode === "sideways" && hudSafeArea(667, 375).top === 44);
    check("A4e phones and opened folding phones get the phone layout, a tall window on a computer doesn't",
        isPhonePage(390, 844) && isPhonePage(844, 390) && isPhonePage(749, 832) &&
        !isPhonePage(900, 1200) && !isPhonePage(1180, 820));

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

const PAGES = [
    // [name, width, height, the device's own edges]
    ["iPhone in Safari", 393, 674, {}],
    ["iPhone, Home Screen", 393, 852, { top: 59, bottom: 34 }],
    ["iPhone SE", 375, 667, {}],
    ["Android, small", 360, 640, {}],
    ["Android, tall", 412, 860, {}],
    ["opened fold", 749, 832, {}],
    ["iPhone sideways", 844, 390, { left: 47, right: 47, bottom: 21 }],
    ["iPhone sideways in Safari", 844, 340, {}],
    ["iPhone SE sideways", 667, 375, {}],
    ["Android sideways", 860, 412, {}]
];

for (const [name, width, height, device] of PAGES) {

    const room = hudSafeArea(width, height, device);
    const box = frame(width, height, room);
    const upright = height > width;
    const across = box.right - box.left;
    const down = box.bottom - box.top;
    const unit = Math.min(across, down) / 6;
    const rack = RACK_ROOM * unit;
    const text = `left ${box.left.toFixed(1)} right ${box.right.toFixed(1)} ` +
        `top ${box.top.toFixed(1)} bottom ${box.bottom.toFixed(1)} rack ${rack.toFixed(1)}`;

    check(`B1 ${name} ${width}x${height}: the table keeps its shape`,
        Math.abs(Math.max(across, down) / Math.min(across, down) - 1.8) < 0.005, text);

    // The rack hangs below the table upright, right of it sideways.
    const right = box.right + (upright ? 0 : rack);
    const bottom = box.bottom + (upright ? rack : 0);
    check(`B2 ${name}: table and rack stay clear of the cards and the buttons`,
        box.left >= room.left - 0.6 && right <= width - room.right + 0.6 &&
        box.top >= room.top - 0.6 && bottom <= height - room.bottom + 0.6, text);

    const fillsWidth = (right - box.left) / (width - room.left - room.right);
    const fillsHeight = (bottom - box.top) / (height - room.top - room.bottom);
    check(`B3 ${name}: and fill their room one way to the last pixel`,
        Math.max(fillsWidth, fillsHeight) > 0.995,
        `${fillsWidth.toFixed(3)} ${fillsHeight.toFixed(3)}`);

}

{
    // The page that started it: nothing to the left of the table and
    // no empty strip between the table and the button column.
    const room = hudSafeArea(393, 674);
    const box = frame(393, 674, room);
    check("B4 393x674: no gap at the left edge or at the button column",
        Math.abs(box.left - 2) < 0.6 && Math.abs(393 - room.right - box.right) < 0.6,
        `left ${box.left.toFixed(1)} right ${box.right.toFixed(1)}`);
    check("B5 and the table is bigger than the 253px it was on 30 December",
        box.right - box.left > 320, (box.right - box.left).toFixed(1));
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
