// Step433E cycle7 batch E trust/settings/admin/newer pin.
// Base step432-work (live aa41f103, money OFF). 27 screens
// x P420x912+L912x420 vs Claude Final boards, same set as
// cycle5 (Settings..HomeGear incl Muted & Blocked).
// Verdict 54/54 PASS, no code fix needed this cycle.
// Run: node src/game3d/ui/tests/Step433ETrustSettingsTest.js
import fs from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
};
const src = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");
const muted = src("../MutedBlockedView.js");
const settings = src("../SettingsView.js");
const trust = src("../trustShared.js");
const missing = src("../MissingPages223Lazy.js");
const adminHtml = src("../../../../public/admin/index.html");
const login = src("../LoginView.js");
const home = src("../HomeView.js");
const termsHtml = src("../../../../public/terms.html");
const privacyHtml = src("../../../../public/privacy.html");

// Muted & Blocked (FinalMutedPlayersP/L)
check("muted title italic 800 28P", muted.includes(
    ".p3d-mb__title{font:italic 800 28px/1.1"));
check("muted title 24L landscape", muted.includes(
    ".p3d-mb__title{font-size:24px}"));
check("muted L two-col muted|blocked", muted.includes(
    ".p3d-mb__cols{display:grid;grid-template-columns:1fr 1fr;"));
check("muted honest device-local wording", muted.includes(
    "Muting hides messages on this device."));
check("muted blocked does not claim matchmaking block", muted.includes(
    "Blocking hides their chat") && !muted.includes(
    "stops challenges and friend"));
check("muted no weight 900", !/font-weight:\s*900|font:\s*900/.test(muted));

// Earlier-cycle fixes still in merged base
check("settings sentence-case labels", settings.includes(
    "#app .px.p3d-settings .p3d-settings__label{") &&
    settings.includes("text-transform:none;letter-spacing:normal}"));
check("admin branding no Barlow 900 request",
    !/Barlow[^"']*900/.test(adminHtml));
check("legal zero placeholders terms (Step450E)", (termsHtml.match(
    /Sir\/legal fill/g) || []).length === 0);
check("legal zero placeholders privacy (Step450E)", (privacyHtml.match(
    /Sir\/legal fill/g) || []).length === 0);
check("terms money OFF stated", termsHtml.includes(
    "Deposits are OFF and payouts are OFF"));

// Cycle6 merged deltas touching E screens (FormErrors/HomeGear)
check("auth labels sentence-case (432A)", login.includes(
    "#app .px.p3d-login .p3d-field__label {\n" +
    "    text-transform: none; letter-spacing: 0; }"));
check("register L label wraps, no ellipsis (432A)", login.includes(
    "font-size: 12px; white-space: normal;"));
check("home L ENTRY FROM label 1.0u (432A)", home.includes(
    ".fh .fh-entry .fh-elab{font-size:calc(var(--u)*1.0)}"));

// Earlier merged deltas touching E-adjacent screens
check("stats match-history sentence case (431C)", trust.includes(
    "#app .px .p3d-trust__all-matches{text-transform:none!important;"));
check("spin balance fixed2 12.40 (431D)", missing.includes(
    "formatUsdt(this.balanceUnits,\n                        { fixed2: true })"));

console.log(`\nStep433ETrustSettingsTest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
