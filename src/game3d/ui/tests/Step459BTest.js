// Step459B cycle27 batch B: dock on Shop too (fixed size
// every page), small-portrait Profile tiles, narrow-
// landscape cue column, tray pocketed/remaining readable,
// ball quality sharp (DPR3 start, aniso16, clearcoat).
// Run: node src/game3d/ui/tests/Step459BTest.js
import fs from "node:fs";
let passed = 0, failed = 0;
const check = (n, c) => { c ? passed++ : failed++;
    console.log(`  ${c ? "PASS" : "FAIL"}  ${n}`); };
const read = (r) => fs.readFileSync(new URL(r, import.meta.url), "utf8");
const main = read("../../main3d.js"), nav = read("../PageNav.js"),
    profile = read("../ProfileView.js"), cue = read("../CueShop.js"),
    hud = read("../GameplayHUD.js"),
    ladder = read("../../core/qualityLadder.js"),
    tex = read("../../balls/BallTextures.js");
console.log("\nSTEP459B DOCK/NATIVE/TRAY/BALL\n");
check("A1 Shop (Badges/Avatars tabs) keeps dock, current=shop",
    main.includes('[VIEW.SHOP]: "shop"') &&
    nav.includes("SHOP:            { back: true, dock: true"));
check("A2 dock tokens still fixed 32/12 PLAY 32/20",
    nav.includes("--dock-icon:32px") &&
    nav.includes("--dock-label:12px") &&
    nav.includes("--dock-play-icon:32px") &&
    nav.includes("--dock-play-font:20px"));
check("B1 Profile 360px tiles whole labels",
    profile.includes("max-width:400px") &&
    profile.includes('data-nav="founding-table"] .h{\n  font-size:10.5px'));
check("B2 CueShop narrow landscape no clipped column",
    cue.includes("minmax(0,1fr) minmax(0,1.25fr)") &&
    cue.includes("max-width:860px") &&
    cue.includes("grid-template-columns:84px minmax(0,1fr) auto"));
// Step460A deliberate: centre tray superseded by per-side
// card trays on each card (Step488: count pill out, chips flex:none).
check("C1 per-card chips, no count pill, no centre tray",
    !hud.includes("p3d-tray") &&
    !hud.includes('"p3d-player__count",') &&
    hud.includes(".p3d-chip{flex:none!important}"));
check("C2 pocketed glossy ring, remaining dim numbered",
    hud.includes("p3d-chip--in") &&
    hud.includes("p3d-chip--left"));
check("D1 ball quality rung0 DPR3 aniso16 clearcoat1",
    /anisotropy: 16,\s*\n\s*pixelRatioCap: 3,/.test(ladder) &&
    ladder.includes("clearcoat: 1,"));
check("D2 ball texture 1280x640 aniso16",
    tex.includes("const WIDTH = 1280") &&
    tex.includes("texture.anisotropy = 16"));
check("D3 quality floor DPR2, clearcoat every rung",
    ladder.includes("pixelRatioCap: 2,") &&
    (ladder.match(/clearcoat: 1,/g) || []).length >= 4);
console.log(`\nStep459B: ${passed} pass / ${failed} fail`);
process.exit(failed ? 1 : 0);
