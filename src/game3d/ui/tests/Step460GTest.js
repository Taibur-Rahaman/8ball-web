// Step460G cycle28 batch G: ratio rule page by page.
// Sir FINAL: PC all landscape; phone portrait = all
// portrait; phone auto-rotate landscape = all landscape;
// phone desktop-site = landscape. No mixed ratios.
// Run: node src/game3d/ui/tests/Step460GTest.js
import { readFileSync } from "node:fs";
import { isProtoPortrait, protoFontSize }
    from "../protoTheme.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
const src = (f) => readFileSync(
    new URL(`../${f}`, import.meta.url), "utf8");
const near = (a, b) => Math.abs(a - b) < 0.01;

console.log("\nSTEP460G RATIO RULE\n");

// Device class decides, not physical rotation.
check("G1 phone portrait is portrait",
    isProtoPortrait(390, 844) && isProtoPortrait(360, 740));
check("G2 phone auto-rotate landscape = landscape",
    !isProtoPortrait(844, 390) && !isProtoPortrait(740, 360));
check("G3 PC wide is landscape",
    !isProtoPortrait(1600, 900) && !isProtoPortrait(1920, 1080) &&
    !isProtoPortrait(1366, 768));
check("G4 PC tall >=1000 is landscape layout full-width",
    !isProtoPortrait(1200, 1600));
check("G5 phone desktop-site (980 wide) is landscape",
    !isProtoPortrait(980, 2121) && !isProtoPortrait(1280, 720));
check("G6 phone portrait font scale, landscape fit",
    near(protoFontSize(390, 844), 390 * 0.029) &&
    near(protoFontSize(844, 390), 390 / 43) &&
    near(protoFontSize(980, 2121), 980 / 80),
    `${protoFontSize(390, 844)} ${protoFontSize(844, 390)}`);
check("G7 PC landscape font unchanged",
    near(protoFontSize(1600, 900), 900 / 43) ||
    near(protoFontSize(1600, 900), 1600 / 80));

// Central ratio sheet: no portrait-lock column remains.
const theme = src("protoTheme.js");
check("G8 no rotated-phone portrait column / lock",
    !/width:min\(440px,100vw\)/.test(theme) &&
    /FINAL ratio rule/.test(theme));
check("G9 orientation decides .P (portrait phone only)",
    /return w<h&&w<=600;/.test(theme));
check("G10 dock not forced into a portrait column",
    !/\.p3d-pagenav\{width:min\(440px/.test(theme));
check("G11 Home/Practice follow device orientation media",
    /orientation:landscape/.test(src("HomeView.js")) &&
    /orientation:portrait/.test(src("HomeView.js")));
check("G12 no single-column forcing on rotated phone",
    !/p3d-clubs__home-grid\{display:flex!important/.test(theme));
check("G13 PC/desktop-site page body spans viewport",
    /@media \(min-width:900px\)\{\s*\.px\.ly\.pg \.pbd\{max-width:none\}/.test(theme));

// Per-page PC landscape full-width.
const profile = src("ProfileView.js");
check("G14 Profile PC landscape grid, no 560 column cap",
    /Step460G/.test(profile) &&
    /grid-template-columns:minmax\(360px,440px\) minmax\(0,1fr\)/.test(profile));
const settings = src("SettingsView.js");
check("G15 Settings PC landscape two-column full-width",
    /Step460G/.test(settings) &&
    /\.px\.p3d-settings \.pbd\{display:grid!important;width:100%/.test(settings));
check("G16 Landscape option stays on phone (auto-rotate)",
    !/orientation-landscape\{\s*display:none/.test(settings));
check("G17 no Portrait option on PC (always landscape)",
    /p3d-settings__orientation-portrait\{\s*display:none!important\}/.test(settings));
const ranks = src("LeaderboardView.js");
check("G18 Ranks PC league rail + list fills width",
    /Step460G/.test(ranks) &&
    /p3d-board__list\{grid-column:2/.test(ranks) &&
    /p3d-board__row\{width:100%/.test(ranks));
const mp = src("missingPages223Shared.js");
check("G19 Practice/mp PC/desktop full-width",
    /Step460G/.test(mp) &&
    /@media \(min-width:900px\)\{\s*\.mp-wrap\{max-width:none;width:100%/.test(mp) &&
    !/width:min\(440px,100vw\)/.test(mp));

// Season design (batch F) and dock core (batch B) files
// are not edited by this batch; ratio wrappers only.
check("G20 no sideways rotation in ratio sheet",
    !/rotate\(90deg\)|rotate\(-90deg\)/.test(theme));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
