// Step435E cycle9 batch E trust/settings/admin pin.
// Base step434 live 559349a0, money OFF. 20 screens x
// P420x912+L912x420 vs Claude Final boards (step435E-qa):
// Settings+gear, Account, Help/Support/Report,
// Terms/Privacy/FairPlay, FormErrors/EmptyStates,
// Admin/AdminReports/Branding (full 77 slots + 6 colour
// tokens), Install sheet+banner, RealityCheck,
// Reconnect self+opponent, Offline.
// Fixes: Admin portrait BACK pill + landscape slider
// target; RealityCheck Tab trap + return focus;
// FairPlay non-modal semantics; Branding labels/40px
// targets/focus ring/live status/nav aria-current;
// Settings switch 44px hit pad + landscape hint fold;
// Account terms 40px; FormErrors check row/link hit
// boxes; Help aria-controls; Terms roving tabs +
// arrow keys + tabpanel; legal panel focus ring.
// Run: node src/game3d/ui/tests/Step435ETest.js
import fs from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
};
const src = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");
const admin = src("../ProtoAdminView.js");
const reality = src("../RealityCheck.js");
const fair = src("../FairPlayView.js");
const settings = src("../SettingsView.js");
const remaining = src("../RemainingScreens.js");
const trust = src("../TrustViews.js");
const login = src("../LoginView.js");
const adminHtml = src("../../../../public/admin/index.html");
const termsHtml = src("../../../../public/terms.html");
const privacyHtml = src("../../../../public/privacy.html");
const slots = src("../../../../shared/branding/brandingSlots.js");

// Admin back pill + slider target
check("admin back pill class", admin.includes("b q p3d-admin__back"));
check("admin back 44px/16px", admin.includes(
    ".px.p3d-admin .p3d-admin__back{min-height:44px;"));
check("admin slider landscape 36px", admin.includes(
    ".px.p3d-admin .p3d-admin__slider{min-height:36px;height:36px}"));
check("admin deposits/payouts stay off copy",
    admin.includes("Deposits and payouts stay off"));

// RealityCheck modal trap
check("reality Tab trap", reality.includes('event.key !== "Tab"') &&
    reality.includes("last.focus?.()") &&
    reality.includes("first.focus?.()"));
check("reality return focus", reality.includes("this._returnFocus") &&
    reality.includes("back.focus()"));
check("reality still aria-modal dialog",
    reality.includes('overlay.setAttribute("aria-modal", "true")'));
check("reality Escape still dismiss",
    reality.includes('event.key === "Escape"'));

// FairPlay honest non-modal
check("fairplay no aria-modal claim",
    !fair.includes('setAttribute("aria-modal"'));
check("fairplay still dialog + Escape",
    fair.includes('root.setAttribute("role", "dialog")') &&
    fair.includes('event.key === "Escape"'));

// Settings hit pad + landscape fold
check("settings switch hit pad", settings.includes(
    ".px .p3d-settings__switch::before") &&
    settings.includes("top:-8px;bottom:-8px"));
check("settings landscape hint fold reclaim",
    settings.includes("orientation hint line 2 was cut"));

// Account + form targets
check("account terms 40px landscape",
    remaining.includes(".p3d345-terms-link{min-height:40px}"));
check("form terms link hit box", login.includes(
    "padding: 13px 2px;") && login.includes("margin: -13px 0;"));
check("form check row hit pad", login.includes(
    "24px label row -> 44px tap row"));

// Help + Terms aria wiring
check("help aria-controls panel", trust.includes(
    "p3d-trust-faq-panel-${item.id}") &&
    trust.includes('row.setAttribute("aria-controls"'));
check("terms roving tabindex", remaining.includes(
    "tab.tabIndex = this._tab === id ? 0 : -1;"));
check("terms arrow keys", remaining.includes('"ArrowRight"') &&
    remaining.includes('"ArrowLeft"') &&
    remaining.includes('"Home"') && remaining.includes('"End"'));
check("terms tabpanel link", remaining.includes(
    'legal.setAttribute("role", "tabpanel")') &&
    remaining.includes('"p3d345-legal-panel"'));
check("legal focus ring", remaining.includes(
    ".px .p3d345-legal:focus-visible{outline:2px solid #c6ff5a;"));

// Branding inventory + labels + targets + focus
check("branding registry 77 slots",
    (slots.match(/"key": "/g) || []).length === 77);
check("branding filter labelled", adminHtml.includes(
    'aria-label="Filter branding slots by name or screen"'));
check("branding colour inputs labelled",
    adminHtml.includes("colour picker") &&
    adminHtml.includes("hex value"));
check("branding upload/reset labelled",
    adminHtml.includes("Choose image file for") &&
    adminHtml.includes("to design default") &&
    adminHtml.includes("to default\""));
check("branding 40px small buttons",
    adminHtml.includes(".btn.sm{min-height:40px}"));
check("branding focus ring", adminHtml.includes(
    "button:focus-visible,input:focus-visible"));
check("branding live status", adminHtml.includes(
    'id="brandColourStatus" role="status"'));
check("admin nav aria-current", adminHtml.includes(
    'b.setAttribute("aria-current","page")'));
check("admin branding no Barlow 900 request",
    !/Barlow[^"']*900/.test(adminHtml));

// Honest legal + money OFF + MODEL/masking/120s unchanged
check("legal zero placeholders (Step450E) terms",
    (termsHtml.match(/Sir\/legal fill/g) || []).length === 0);
check("legal zero placeholders (Step450E) privacy",
    (privacyHtml.match(/Sir\/legal fill/g) || []).length === 0);
check("terms money OFF stated",
    termsHtml.includes("Deposits are OFF and payouts are OFF"));
check("terms computer labelled (Step450E)",
    termsHtml.includes("labelled computer opponent") && !termsHtml.includes("(MODEL)"));
check("terms 120s + masking in facts",
    remaining.includes("held for 120 seconds") &&
    remaining.includes("first 3 \" +"));
check("no weight 900 in touched views",
    ![admin, reality, fair, settings].some((s) =>
        /font-weight:\s*900|font:\s*900/.test(s)));

console.log(`\nStep435ETest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
