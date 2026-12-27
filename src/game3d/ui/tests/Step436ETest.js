// Step436E cycle10 batch E trust/settings/admin pin.
// Base step435 live 8a6ad3ca, money OFF. 20 screens x
// P420x912+L912x420 vs Claude Final boards
// (step436E-qa). Fresh angle: keyboard focus loss on
// re-render + radio patterns + headings + contrast.
// Fixes: Settings/Report/Help/Terms/Admin focus
// restored after re-render; Report+Support roving
// radios with arrows (aria-pressed dropped); Settings
// segment names disambiguated (Auto x2); Admin live
// status + slider aria-valuetext; Admin/AdminReports/
// Replays/Install headings; Terms/FairPlay h2 order;
// install banner Escape + HOW aria-expanded; admin
// page --ink3 contrast 3.85->5.17, login/cfg labels,
// placeholder-only inputs labelled.
// Run: node src/game3d/ui/tests/Step436ETest.js
import fs from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
};
const src = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");
const settings = src("../SettingsView.js");
const trust = src("../TrustViews.js");
const remaining = src("../RemainingScreens.js");
const admin = src("../ProtoAdminView.js");
const reports = src("../AdminReportsView.js");
const fair = src("../FairPlayView.js");
const install = src("../InstallPrompt.js");
const replays = src("../ReplaysView.js");
const adminHtml = src("../../../../public/admin/index.html");
const termsHtml = src("../../../../public/terms.html");
const privacyHtml = src("../../../../public/privacy.html");
const slots = src("../../../../shared/branding/brandingSlots.js");

// Focus restored after re-render
check("settings focus restore", settings.includes("activeKey") &&
    settings.includes("this._controls[activeKey].focus()"));
check("settings segment names unique",
    settings.includes("`${label}: ${text}`"));
check("help focus restore", trust.includes(
    "this.faqButtons?.[item.id]?.focus?.()"));
check("report focus restore", trust.includes(
    "this.reasonButtons?.[id]?.focus?.()"));
check("terms tab focus restore", remaining.includes(
    "this._tabButtons?.[id]?.focus?.()"));
check("admin save focus restore", admin.includes("saveKey") &&
    admin.includes("this[saveKey]?.focus?.()"));

// Radio patterns
check("report roving tabindex", trust.includes(
    "row.tabIndex = on ||"));
check("report arrows", trust.includes('"ArrowDown"') &&
    trust.includes("this.chooseReason(next)"));
check("report no aria-pressed on radio",
    !trust.includes('row.setAttribute("aria-pressed"'));
check("support radiogroup", remaining.includes(
    'card.setAttribute("role", "radiogroup")'));
check("support roving + arrows", remaining.includes(
    "row.tabIndex = on ? 0 : -1;") &&
    remaining.includes("next.row.focus?.()"));

// Admin status + sliders + headings
check("admin live status", admin.includes(
    'statusEl.setAttribute?.("aria-live", "polite")'));
check("admin slider valuetext",
    (admin.match(/aria-valuetext/g) || []).length >= 4);
check("admin heading", admin.includes(
    'adminTitle.setAttribute?.("aria-level", "1")'));
check("admin-reports heading", reports.includes(
    'reportsTitle.setAttribute?.("aria-level", "1")'));
check("replays heading", replays.includes(
    'replaysTitle.setAttribute?.("aria-level", "1")'));
check("install sheet heading", trust.includes(
    'title.setAttribute?.("aria-level", "1")'));
check("terms legal h2", remaining.includes(
    'this._el("h2", null, section.title)') &&
    remaining.includes(".p3d345-legal h2"));
check("fairplay h2", !fair.includes('createElement("h3")') &&
    (fair.match(/createElement\("h2"\)/g) || []).length === 2);

// Install banner
check("banner Escape snoozes", install.includes(
    'event.key === "Escape"') && install.includes("this.snooze()"));
check("banner snooze without storage", install.includes("_snoozedSession"));
check("banner HOW aria-expanded",
    install.includes('"aria-expanded"'));

// Admin page contrast + labels + branding inventory
check("admin ink3 contrast token",
    adminHtml.includes("--ink3:#7E8774"));
check("admin login labels", adminHtml.includes(
    '<label for="email">') &&
    adminHtml.includes('<label for="password">'));
check("admin cfg labels associated",
    adminHtml.includes('for="${m[1]}"'));
check("admin placeholder inputs labelled",
    adminHtml.includes('aria-label="Search username or email"') &&
    adminHtml.includes('aria-label="Announcement title"'));
check("branding registry 77 slots",
    (slots.match(/"key": "/g) || []).length === 77);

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
check("admin deposits/payouts stay off copy",
    admin.includes("Deposits and payouts stay off"));
check("no weight 900 in touched views",
    ![admin, settings, fair, install].some((s) =>
        /font-weight:\s*900|font:\s*900/.test(s)));

console.log(`\nStep436ETest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
