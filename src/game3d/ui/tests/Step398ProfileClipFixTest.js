// STEP 398 — live wide YOURS/SHOP clip (head cb03c7af).
// Explicit minmax(0,1fr) avatar column counts per
// breakpoint (5th card fits whole or wraps), headings
// wrap, Profile badge/avatar grids bounded to column.
// Logout in-flow, featured shelf, topbar SOON unchanged.
// Money OFF. Run:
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

const profile = read("../ProfileView.js");
const p398 = profile.slice(
    profile.indexOf("Step398 (live wide clip"));
check("2a badge grid bounded min(560px,100%)",
    p398.includes("max-width:min(560px,100%)") &&
    p398.includes(
        "repeat(auto-fill,minmax(min(76px,100%),1fr))"));
check("2b avatar grid bounded min(460px,100%)",
    p398.includes("max-width:min(460px,100%)") &&
    p398.includes(
        "repeat(auto-fill,minmax(min(52px,100%),1fr))"));
check("2c cells/slots/name bounded, name wraps",
    p398.includes(".p3d-badges__cell,") &&
    p398.includes("overflow-wrap:anywhere"));
check("2d section children + headings bounded/wrap",
    p398.includes("[data-profile-section]>*{") &&
    p398.includes(".sec .h{min-width:0;white-space:normal;"));
check("2e featured shelf still 3-card row",
    profile.includes(
        "grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; }"));
check("2f logout still in-flow (static, full width)",
    profile.includes(".px.p3d-profile .p3d-profile__foot{" +
        "position:static;") &&
    profile.includes(".p3d-profile__logout{width:100%}"));
check("2g wide centred 560 column untouched",
    profile.includes("width:min(560px,100%)"));

const dep = read("../../../../server/config/deposits.js");
const pay = read(
    "../../../../server/payments/PayoutProviderContract.js");
check("3 money OFF allowlists empty",
    dep.includes("Object.freeze([])") &&
    pay.includes("Object.freeze([])"));

console.log(`\nSTEP398: ${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
