// Step430E cycle4 batch E trust/settings/admin/newer pin.
// Base step429-merged (live 30d111b9, money OFF).
// Screens vs Claude Final P/L: Settings Account Help
// Support Terms Privacy FairPlay Report History Install
// Blocked Admin AdminReports Branding Coach Replays
// Affiliate FormErrors EmptyStates Splash Offline
// FirstGame Incoming ChallengeSent LossCare HomeGear
// (26 x P420x912+L912x420; Privacy/Admin/AdminReports/
// Branding/Coach/Affiliate no board, FormErrors/
// EmptyStates single pattern board).
// Font rule (Step428): italic headings, straight body,
// page title 28P/24L, no weight 900.
// Run: node src/game3d/ui/tests/Step430ETrustSettingsTest.js
import fs from "node:fs";

let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
};
const src = (rel) => fs.readFileSync(
    new URL(rel, import.meta.url), "utf8");
const settings = src("../SettingsView.js");
const remaining = src("../RemainingScreens.js");
const trust = src("../trustShared.js");
const typo = src("../arenaTypography.js");
const coach = src("../CoachDrillsView.js");
const affiliate = src("../AffiliateView.js");
const missing = src("../MissingScreens.js");
const missingPages = src("../MissingPages223.js");
const adminHtml = src("../../../../public/admin/index.html");
const termsHtml = src("../../../../public/terms.html");
const privacyHtml = src("../../../../public/privacy.html");
const glossy = src("../glossyIcons.js");

// 1 Settings sentence-case labels/segments (FinalSettingsP/L)
check("1 settings row labels sentence case, not caps",
    settings.includes(
        "#app .px.p3d-settings .p3d-settings__label{") &&
    settings.includes("text-transform:none;letter-spacing:normal}"));
check("1 settings segment choices sentence case",
    settings.includes(
        "#app .px.p3d-settings .p3d-settings__segment button{") &&
    settings.includes("text-transform:none;letter-spacing:.01em}"));
check("1 settings section labels straight small caps",
    settings.includes(
        "#app .px.p3d-settings .p3d-settings__seclabel .h{") &&
    settings.includes("font-style:normal!important}"));
check("1 settings L orientation segment compact, clear of dock",
    settings.includes("Step430E cycle4 (FinalSettingsL)") &&
    settings.includes("font-size:12px;min-height:32px}"));

// 2 Section heads straight small caps, titles italic
check("2 remaining sec heads small straight caps, danger red",
    remaining.includes(
        "#app .px.p3d345-page .sec .h{font:700 11px/1") &&
    remaining.includes(
        "#app .px.p3d345-page .p3d345-card--danger .sec .h{color:#ff7a7a}"));
check("2 trust sec heads straight, not italic .h",
    trust.includes(
        "#app .px.p3d-trust-page .sec .h{font:700 11px/1") &&
    trust.includes("font-style:normal!important}"));
check("2 page titles italic 28P/24L token sheet",
    typo.includes("--type-title-size:28px") &&
    typo.includes("--type-title-size:24px") &&
    typo.includes("font-style:italic!important;font-weight:800!important"));

// 3 Affiliate/AdminReports titles join 28P/24L list
check("3 affiliate + admin-reports titles 28P/24L",
    typo.includes("#app .p3d-affiliate__title") &&
    typo.includes("#app .p3d-admin-reports__title{") &&
    typo.includes("font-size:var(--type-title-size)!important"));

// 4 Admin/Branding public page font system, no 900
check("4 admin headings italic 800, brand italic 800",
    adminHtml.includes(
        'h1,h2{font-family:"Barlow Condensed",sans-serif;' +
        "font-style:italic;font-weight:800") &&
    adminHtml.includes(
        "nav .brand{font-family:\"Barlow Condensed\",sans-serif;" +
        "font-style:italic;font-weight:800;font-size:24px"));
check("4 admin page title 28P/24L, subheading straight 18",
    adminHtml.includes(".head h2{font-size:28px;line-height:1}") &&
    adminHtml.includes(
        "@media(orientation:landscape) and (max-height:500px)" +
        "{.head h2{font-size:24px}") &&
    adminHtml.includes(
        'h3{font-family:"Barlow Condensed",sans-serif;' +
        "font-style:normal;font-weight:800;font-size:18px"));
check("4 admin no weight 900 anywhere",
    !/900/.test(adminHtml));

// 5 Coach diagram labels do not overlap at 420px
check("5 coach diagram labels small straight, spread",
    coach.includes(".px .p3d-coach__diagram .lbl{font-size:11px;") &&
    coach.includes('label(56, 15, "Cut about 40°")') &&
    coach.includes('label(42, 68, "Ghost ball")') &&
    coach.includes('label(76, 74, "Contact point")') &&
    coach.includes('label(85, 34, "Pocket line")'));

// 6 Affiliate link card padding, money two decimals, L columns
check("6 affiliate invite card padded, label not clipped",
    affiliate.includes(".px.p3d-affiliate .cut.on{padding:14px}"));
check("6 affiliate wagered amount two decimals",
    affiliate.includes(
        "formatUsdt(total.amountUnits, { fixed2: true })"));
check("6 affiliate L columns shrink, card widens",
    affiliate.includes(
        "grid-template-columns: minmax(0,1.6fr) minmax(0,1fr);") &&
    affiliate.includes(
        ".p3d-affiliate-page .p3d-over__card{width:min(880px,100vw)}"));

// 7 Loss/Waiting money two decimals, rating grouped
check("7 loss entry/balance two decimals, rating grouped",
    missing.includes(
        "formatUsdt(m.entryFeeUnits, { fixed2: true })") &&
    missing.includes(
        "formatUsdt(m.balanceUnits, { fixed2: true })") &&
    missing.includes('m.ratingBefore.toLocaleString("en-US")'));
check("7 waiting win amount two decimals",
    missingPages.includes(
        "win ${formatUsdt(model.winnerUnits, { fixed2: true })}"));

// 8 Gear icon ring + teeth, shared
check("8 settings gear ring + inner circle + teeth",
    glossy.includes('<circle cx="12" cy="12" r="6.4"/>') &&
    glossy.includes('<circle cx="12" cy="12" r="2.2"/>') &&
    glossy.includes("M12 2.8v2.8"));

// 9 Legal placeholders honest, money OFF stated
check("9 terms launch draft + placeholders + deposits OFF",
    termsHtml.includes("launch draft, not in effect yet") &&
    termsHtml.includes("[Sir/legal fill:") &&
    termsHtml.includes("Deposits are OFF and payouts are OFF"));
check("9 privacy launch draft + placeholders + deposits off",
    privacyHtml.includes("launch draft, not in effect yet") &&
    privacyHtml.includes("[Sir/legal fill:") &&
    privacyHtml.includes("deposits and payouts off"));

console.log(`\nStep430ETrustSettings: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
