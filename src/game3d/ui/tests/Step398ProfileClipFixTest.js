// STEP 398 — live wide YOURS/SHOP clip (head cb03c7af).
// Explicit minmax(0,1fr) avatar column counts per
// breakpoint (5th card fits whole or wraps), headings
// wrap, Profile badge/avatar grids bounded to column.
// Logout in-flow, featured shelf, topbar SOON unchanged.
// Money OFF. The profile's own grids: since 2 Jan 2027 in
// RanksShopClubsProfileTest.js and ProfileViewTest.js. Run:
// node src/game3d/ui/tests/Step398ProfileClipFixTest.js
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

console.log("\nSTEP398 PROFILE/SHOP WIDE CLIP FIX\n");

const shop = read("../ShopView.js");
const step398 = shop.slice(shop.indexOf("Step398 (live wide clip"));
check("1a explicit 3-col avatar grid >=700",
    step398.includes("@media (min-width:700px)") &&
    step398.includes(
        "grid-template-columns:repeat(3, minmax(0,1fr))"));
check("1b explicit 4-col >=1024",
    step398.includes("@media (min-width:1024px)") &&
    step398.includes(
        "grid-template-columns:repeat(4, minmax(0,1fr))"));
check("1c explicit 5-col >=1440 (5th fits whole)",
    step398.includes("@media (min-width:1440px)") &&
    step398.includes(
        "grid-template-columns:repeat(5, minmax(0,1fr))"));
check("1d explicit 6-col >=1800",
    step398.includes("@media (min-width:1800px)") &&
    step398.includes(
        "grid-template-columns:repeat(6, minmax(0,1fr))"));
check("1e two columns are minmax(0,1fr) bounded",
    step398.includes(
        "grid-template-columns:repeat(2, minmax(0,1fr))") &&
    step398.includes(".b353-av-col { width:100%; }"));
check("1f grid/card width bounded to column",
    step398.includes(".b353-av-col .gd2 {\n" +
        "    width:100%; min-width:0; max-width:100%;") &&
    step398.includes(".b353-av-col .gd2 > .cut {\n" +
        "    min-width:0; max-width:100%;"));
check("1g EARNED heading wraps, never clips",
    step398.includes(".b353-av-col .sec .h {") &&
    step398.includes("white-space:normal;") &&
    step398.includes("overflow-wrap:anywhere;") &&
    shop.includes('"EARNED, NEVER SOLD"'));
check("1h portrait design 4-col grid untouched",
    shop.includes(
        "grid-template-columns:repeat(4, minmax(0,1fr)); }"));
check("1i BUY SOON preview door to AvatarBuy sheet (Step421D1)",
    shop.includes("onBuyAvatar(firstLocked)") &&
    shop.includes("b353-doom-buy"));

const dep = read("../../../../server/config/deposits.js");
const pay = read(
    "../../../../server/payments/PayoutProviderContract.js");
check("3 money OFF allowlists empty",
    dep.includes("Object.freeze([])") &&
    pay.includes("Object.freeze([])"));

console.log(`\nSTEP398: ${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
