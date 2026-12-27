// Step434E cycle8 batch E trust/settings pin.
// Base step433 live bf233bf3, money OFF. 20 screens x
// P420x912+L912x420 vs Claude Final boards (step434E-qa):
// Settings+gear, Account, Help/Support/Report,
// Terms/Privacy/FairPlay, FormErrors/EmptyStates,
// Admin/AdminReports/Branding (full 77 slots + 6 colour
// tokens), Install sheet+banner, RealityCheck,
// Reconnect self+opponent, Offline.
// Fixes: RealityCheck (body-mounted, missed Step428 sheet)
// title italic 28P/24L, fixed2 amounts, Escape=keep,
// 44px limits target; typography exceptions (install
// eyebrow, Not now sentence case, Admin straight subheads
// + % numbers, OppAway name sentence, empty disc number);
// Branding filter width (placeholder clipped); AdminReports
// human dates; Escape=Back Settings, Escape=Not now Install.
// Run: node src/game3d/ui/tests/Step434ETrustSettingsTest.js
import fs from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
};
const src = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");
const reality = src("../RealityCheck.js");
const typo = src("../arenaTypography.js");
const adminHtml = src("../../../../public/admin/index.html");
const reports = src("../AdminReportsView.js");
const settings = src("../SettingsView.js");
const trust = src("../TrustViews.js");
const termsHtml = src("../../../../public/terms.html");
const privacyHtml = src("../../../../public/privacy.html");
const slots = src("../../../../shared/branding/brandingSlots.js");

// RealityCheck system font + money + Escape + target
check("reality title italic 800 28P", reality.includes(
    ".p3d-reality__title { margin:0; font:italic 800 28px/1.05"));
check("reality title 24L landscape", reality.includes(
    ".p3d-reality__title{font-size:24px}"));
check("reality keep primary italic", reality.includes(
    "font:italic 800 15px/1"));
check("reality amounts fixed2", (reality.match(/fixed2: true/g) || []).length === 3);
check("reality Escape dismisses (keep, not logout)",
    reality.includes('event.key === "Escape"') &&
    reality.includes("this.dismiss();"));
check("reality limits 44px target", reality.includes("min-height:44px; padding:0 12px"));
check("reality no weight 900", !/font-weight:\s*900|font:\s*900/.test(reality));

// Typography exceptions
check("install eyebrow straight", typo.includes(
    "#app .p3d-install__title{") &&
    typo.includes("font-size:10px!important;letter-spacing:.18em!important}"));
check("not now sentence case", typo.includes(
    "#app .px .p3d-trust__not-now.b{") &&
    typo.includes("text-transform:none!important}"));
check("admin subheads straight 18/17", typo.includes(
    "#app .px.p3d-admin .p3d-admin__card .h{font-style:normal!important;") &&
    typo.includes("font-size:17px!important"));
check("oppaway title straight sentence", typo.includes(
    "p3d-trust-reconnect--opponent .p3d-trust__reconnect-title{"));
check("empty disc number straight", typo.includes(
    "#app .px .p3d-replays__empty-disc{font-style:normal!important;"));

// Branding full inventory + filter
check("branding registry 77 slots", (slots.match(/"key": "/g) || []).length === 77);
check("branding filter readable width", adminHtml.includes(
    ".head .tools #brandQ{width:min(340px,100%);min-height:40px}"));
check("admin branding no Barlow 900 request", !/Barlow[^"']*900/.test(adminHtml));

// AdminReports human dates, raw ISO gone from rows
check("admin reports human time", reports.includes("export function formatReportTime") &&
    reports.includes("formatReportTime(report.createdAt)") &&
    !reports.includes("String(report.createdAt)"));

// Escape = Back / Not now, visible-only
check("settings Escape is back", settings.includes("this._onEscape") &&
    settings.includes("getClientRects"));
check("install Escape dismisses", trust.includes(
    "Escape dismisses the sheet exactly"));

// Honest legal + money OFF unchanged
check("legal zero placeholders terms (Step450E)", (termsHtml.match(/Sir\/legal fill/g) || []).length === 0);
check("legal zero placeholders privacy (Step450E)", (privacyHtml.match(/Sir\/legal fill/g) || []).length === 0);
check("terms money OFF stated", termsHtml.includes("Deposits are OFF and payouts are OFF"));
check("manifest icons all present", [72,96,128,144,152,180,192,256,384,512].every(n=>fs.existsSync(new URL(`../../../../public/icons/icon-${n}.png`,import.meta.url))||fs.existsSync(new URL(`../../../../public/icons-b64/icon-${n}.png.b64`,import.meta.url))));
check("terms computer labelled (Step450E)", termsHtml.includes("labelled computer opponent") && !termsHtml.includes("(MODEL)"));

console.log(`\nStep434ETrustSettingsTest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
