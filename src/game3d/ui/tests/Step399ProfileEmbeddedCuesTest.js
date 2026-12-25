// STEP 399 — Profile wide embedded cues squeeze
// (live FAIL head 031bdb2c). The embedded CueShop's
// standalone >=700 two-column layout (401px hero + 1fr,
// 480px at >=1400) inside the centred 560 Profile
// column left YOURS/SHOP/EARNED a leftover strip
// (115px at 1024, 0px at >=1440). Fix is scoped to
// .p3d-profile: section full column width, cue columns
// stack >=700. Standalone Shop/CueShop untouched,
// portrait <700 untouched, money OFF. Run:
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

const profile = read("../ProfileView.js");
const p399 = profile.slice(
    profile.indexOf("Step399 (live wide FAIL"));
check("1a Step399 block present in ProfileView",
    p399.length > 0);
check("1b embedded cues section full column width",
    p399.includes(".px.p3d-profile .p3d-cues{") &&
    p399.includes("width:100%;max-width:100%;min-width:0;") &&
    p399.includes("align-self:stretch;box-sizing:border-box}"));
check("1c cue columns stack >=700 (no 401px hero split)",
    p399.includes("@media (min-width:700px){") &&
    p399.includes(
        ".px.p3d-profile .p3d-cues .b353-cue-cols{") &&
    p399.includes("display:flex;flex-direction:column;gap:8px;"));
check("1d each cue column full width bounded",
    p399.includes(
        ".px.p3d-profile .p3d-cues .b353-cue-col{") &&
    p399.includes("width:100%;max-width:100%;min-width:0;"));
check("1e cues grid single column rows >=700",
    p399.includes(
        ".px.p3d-profile .p3d-cues .p3d-cues__grid{") &&
    p399.includes("display:flex;flex-direction:column;gap:6px;"));
check("1f cue cards full width bounded",
    p399.includes(".px.p3d-profile .p3d-cues .p3d-cue{") &&
    p399.includes("width:100%;max-width:100%;min-width:0;"));
check("1g no grid-template-columns in Step399 block",
    !p399.slice(0, p399.indexOf("`;"))
        .includes("grid-template-columns"));
check("1h every Step399 selector scoped to .p3d-profile",
    p399.slice(0, p399.indexOf("`;"))
        .split("\n")
        .filter((l) => l.trim().endsWith("{") &&
            l.includes(".p3d-cues"))
        .every((l) => l.includes(".px.p3d-profile .p3d-cues")));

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

check("3a portrait embedded cues still base flex column",
    cueShop.includes(
        ".px .p3d-cues .b353-cue-cols { display:flex;") &&
    cueShop.includes("flex-direction:column; gap:8px; }"));
check("3b wide centred 560 column untouched",
    profile.includes("width:min(560px,100%)"));
check("3c featured shelf still 3-card row",
    profile.includes(
        "grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; }"));
check("3d logout still in-flow (static, full width)",
    profile.includes(".px.p3d-profile .p3d-profile__foot{" +
        "position:static;") &&
    profile.includes(".p3d-profile__logout{width:100%}"));
check("3e cues appended after badges, before rewards/foot",
    profile.indexOf("this.bodyEl.appendChild(this.cueShop.element)") >
        profile.indexOf("this.bodyEl.appendChild(this._badgesSection)") &&
    profile.indexOf("this.bodyEl.appendChild(this.cueShop.element)") <
        profile.lastIndexOf("this._appendFoot();"));

const dep = read("../../../../server/config/deposits.js");
const pay = read(
    "../../../../server/payments/PayoutProviderContract.js");
check("4 money OFF allowlists empty",
    dep.includes("Object.freeze([])") &&
    pay.includes("Object.freeze([])"));

console.log(`\nSTEP399: ${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);
