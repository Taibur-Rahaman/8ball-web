// STEP 399 — Profile wide embedded cues squeeze
// (live FAIL head 031bdb2c). The embedded CueShop's
// standalone >=700 two-column layout (401px hero + 1fr,
// 480px at >=1400) inside the centred 560 Profile
// column left YOURS/SHOP/EARNED a leftover strip
// (115px at 1024, 0px at >=1440). Fix is scoped to
// .p3d-profile: section full column width, cue columns
// stack >=700. Standalone Shop/CueShop untouched,
// portrait <700 untouched, money OFF.
// Since 2 Jan 2027 the profile holds no cue shop: cues are in
// the Shop only. What is left here is the Shop's own layout. Run:
// node src/game3d/ui/tests/Step399ProfileEmbeddedCuesTest.js
import fs from "node:fs";

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else {
        failed += 1;
        console.log("  FAIL", label, detail ? `- ${detail}` : "");
    }
}
const read = (rel) =>
    fs.readFileSync(new URL(rel, import.meta.url), "utf8");

console.log("\nSTEP399 PROFILE EMBEDDED CUES FIX\n");

const cueShop = read("../CueShop.js");
check("2a standalone CueShop two-column layout untouched",
    cueShop.includes(
        "grid-template-columns:minmax(0,401px) minmax(0,1fr);") &&
    cueShop.includes(
        "grid-template-columns:minmax(0,480px) minmax(0,1fr); }"));
check("2b standalone groups YOURS/SHOP/EARNED intact",
    cueShop.includes('["YOURS",') &&
    cueShop.includes('["SHOP",') &&
    cueShop.includes('["EARNED, NEVER SOLD",'));
check("2c BUY SOON / HOW behaviour untouched",
    cueShop.includes('"BUY \\u00b7 SOON"') &&
    cueShop.includes('skin.earned ? "HOW"'));


const dep = read("../../../../server/config/deposits.js");
const pay = read(
    "../../../../server/payments/PayoutProviderContract.js");
check("4 money OFF allowlists empty",
    dep.includes("Object.freeze([])") &&
    pay.includes("Object.freeze([])"));

console.log(`\nSTEP399: ${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
