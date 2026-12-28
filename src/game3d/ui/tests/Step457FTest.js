// Step457F cycle25 batch F: wide marketing fix (Sir
// screenshots 28 Dec 19:56 - Own Your Table + Player
// Passport narrow column, dim title, clipped username /
// stamps, giant notification badge over wallet/+).
// Run: node src/game3d/ui/tests/Step457FTest.js
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../../../..");
let passed = 0, failed = 0;
function check(label, cond, detail = "") {
    if (cond) { passed += 1; console.log("  PASS", label); }
    else { failed += 1;
        console.log("  FAIL", label, detail ? "-> " + detail : ""); }
}
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const mkt = read("src/game3d/ui/MarketingViews.js");
const hud = read("src/game3d/ui/CurrencyHud.js");

// 1 wide card measure + HUD inset (no shrink-wrap column,
// head clear of the fixed HUD gradient)
check("1 card wide measure min(1180px,100%)",
    mkt.includes(
        ".p3d-mkt-page .p3d-over__card{width:min(1180px,100%)"));
check("2 page insets below HUD",
    mkt.includes(".p3d-mkt-page{padding:86px 14px 14px") &&
    mkt.includes(".p3d-mkt-page{padding:92px 24px 18px}"));
check("3 card text left, not centred",
    mkt.includes("min-width:0;max-width:100%;text-align:left"));
// 4 title contrast
check("4 title bright + opaque",
    mkt.includes(
        ".px.p3d-mkt .p3d-mkt__title{color:#F4F6EE;opacity:1"));
// 5 two-column wide grid, passport stamps 4-across
check("5 wide founding two-column grid",
    mkt.includes(
        "grid-template-columns:minmax(0,1.35fr) minmax(0,1fr)"));
check("6 wide passport identity/stamps split",
    mkt.includes(".px.p3d-mkt--passport .p3d-mkt__cols{") &&
    mkt.includes(
        "grid-template-columns:minmax(0,0.9fr) minmax(0,1.6fr)"));
check("7 stamps 4-across wide + landscape",
    (mkt.match(/repeat\(4,minmax\(0,1fr\)\)/g) || []).length >= 2);
check("8 stamps 2-across portrait",
    mkt.includes("repeat(2,minmax(0,1fr))"));
// 9 no clipped words: wrap rules + username tooltip
check("9 username/stamp words wrap anywhere",
    mkt.includes(".px.p3d-mkt .p3d-mkt__big{" +
        "overflow-wrap:anywhere") &&
    mkt.includes(".px.p3d-mkt .p3d-mkt__stamp-label,"));
check("10 username tooltip carries exact name",
    mkt.includes('nameEl.setAttribute?.("title", ' +
        'p.username || "Player")'));
// 11 form spacing
check("11 form fields/inputs/agree spaced",
    mkt.includes(".px.p3d-mkt .p3d-mkt__field{margin:0 0 14px}") &&
    mkt.includes("min-height:52px;font-size:16px"));
// 12 badge: fixed px pinned to bell corner, cannot reach
// wallet/+ (old nested-media rule dropped its sizing and
// proto em badge scaled giant on wide)
check("12 badge fixed px at bell corner",
    hud.includes(".px.p3d-chud .p3d-chud__badge{" +
        "position:absolute;z-index:3;") &&
    hud.includes("top:-7px;right:-7px;min-width:20px;" +
        "height:20px"));
check("13 badge pointer-events none kept",
    hud.includes("box-shadow:0 0 0 2px #070A07;") &&
    hud.includes("pointer-events:none}"));
check("14 deposit + fixed px size",
    hud.includes(".px.p3d-chud .p3d-chud__deposit{" +
        "width:34px;height:34px"));
check("15 wide identity chip really hidden",
    hud.includes("@media (min-width:1000px){\n" +
        " .px.p3d-chud .p3d-chud__identity{" +
        "display:none!important}"));
// 16 honest marketing / money OFF copy untouched
check("16 honest copy kept",
    mkt.includes("Money play is off in this beta") &&
    mkt.includes("bought or pre-awarded") &&
    mkt.includes("does not guarantee a spot") &&
    !/pay now|deposit now/i.test(mkt));

console.log(`Step457F ${passed} pass ${failed} fail`);
process.exit(failed ? 1 : 0);
