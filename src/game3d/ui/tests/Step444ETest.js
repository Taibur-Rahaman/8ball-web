// Step444E cycle15 batch E: trust/settings/admin/support/
// help/legal/install/fullscreen. Pins cycle15 fixes:
// keyboard/focus/tap-target angle - Escape=Back on every
// task page (typing-guarded, Account delete disarms
// first, install sheet still single), Help aria-controls
// panels always in DOM, Terms per-tab scroll, Settings
// row-words tap + switch hit area, Admin/AdminReports
// focus restore across re-renders, branding unsaved
// colour drafts + admin silent-render focus/scroll.
// Money OFF, legal placeholders honest, MODEL labelled,
// masking first3+###, 120s reconnect.
// Run: node src/game3d/ui/tests/Step444ETest.js
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import SettingsView from "../SettingsView.js";
import ProtoAdminView from "../ProtoAdminView.js";
import AdminReportsView from "../AdminReportsView.js";
import { HelpView, ReportProblemView, AddToHomeView }
    from "../TrustViews.js";
import { AccountView, TermsPrivacyView }
    from "../RemainingScreens.js";
import { makeDocument } from "./ProgressionUiTestSupport.js";

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../../../..");
let passed = 0, failed = 0;
function check(label, cond, detail = "") {
    if (cond) { passed += 1; console.log("  PASS", label); }
    else {
        failed += 1;
        console.log("  FAIL", label, detail ? "-> " + detail : "");
    }
}
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
function walk(node, out = []) {
    if (!node || typeof node !== "object") return out;
    out.push(node);
    for (const c of node.children || []) walk(c, out);
    return out;
}
function keyDoc() {
    const doc = makeDocument();
    doc.listeners = {};
    doc.addEventListener = (t, f) => {
        (doc.listeners[t] ||= []).push(f);
    };
    doc.activeElement = null;
    return doc;
}
const escape = (doc, target = { tagName: "BODY" }) =>
    (doc.listeners.keydown || []).forEach(
        (f) => f({ key: "Escape", target }));
const onScreen = (v) => {
    v.element.getClientRects = () => [{}];
};

// 1 settings row words tap toggles
{
    const v = new SettingsView({ document: makeDocument(),
        onChange: () => Promise.resolve() });
    const words = walk(v.element).find((n) =>
        String(n.className).includes("p3d-settings__words"));
    const before = v.preferences.haptics;
    (words.listeners.click || []).forEach((f) => f());
    check("1 settings row-words tap toggles",
        v.preferences.haptics === !before);
    check("2 switch hit area taller than its look",
        /p3d-settings__switch::before\{content:"";position:absolute;inset:-8px 0\}/
            .test(read("src/game3d/ui/SettingsView.js")));
}
// 3 help aria-controls panels exist, hidden when closed
{
    const v = new HelpView({ document: makeDocument(),
        onBack: () => {}, onNavigate: () => {} });
    const nodes = walk(v.element);
    const panels = nodes.filter((n) =>
        String(n.getAttribute?.("id") || n.id || "").startsWith("p3d-trust-faq-panel-"));
    const buttons = Object.values(v.faqButtons || {});
    check("3 help every aria-controls panel in DOM",
        buttons.length > 0 &&
        panels.length === buttons.length &&
        panels.some((p) => p.hidden === true) &&
        panels.some((p) => !p.hidden),
        `${panels.length}/${buttons.length}`);
}
// 4 terms per-tab scroll kept
{
    const v = new TermsPrivacyView({ doc: makeDocument(),
        onBack: () => {} });
    v._legalEl.scrollTop = 400;
    v._tabButtons.privacy.click();
    const privTop = v._legalEl.scrollTop;
    v._tabButtons.terms.click();
    check("4 terms scroll kept per tab",
        privTop === 0 && v._legalEl.scrollTop === 400,
        `${privTop}/${v._legalEl.scrollTop}`);
}
// 5-7 Escape=Back help/report, typing guard
{
    let backs = 0;
    const doc = keyDoc();
    const v = new HelpView({ document: doc,
        onBack: () => { backs += 1; },
        onNavigate: () => {} });
    onScreen(v);
    escape(doc, { tagName: "TEXTAREA" });
    const whileTyping = backs;
    escape(doc);
    check("5 help Escape=Back, never while typing",
        whileTyping === 0 && backs === 1);
}
{
    let backs = 0;
    const doc = keyDoc();
    const v = new ReportProblemView({ document: doc,
        onBack: () => { backs += 1; },
        supportClient: { async reportProblem() {
                return { ok: true }; },
            async myReports() {
                return { ok: true, reports: [] }; } } });
    onScreen(v);
    escape(doc);
    check("6 report Escape=Back", backs === 1);
}
// 7 account delete disarm, then leave
{
    let backs = 0;
    const doc = keyDoc();
    const v = new AccountView({ doc,
        onBack: () => { backs += 1; },
        getAccount: () => ({ username: "p",
            email: "p@example.com", emailVerified: true }),
        onDeleteAccountRequest: async () => ({ ok: true }) });
    onScreen(v);
    await v._deleteTap();
    escape(doc);
    const disarmed = v.deleteState === "idle" && backs === 0;
    escape(doc);
    check("7 account Escape disarms delete, then backs",
        disarmed && backs === 1);
}
// 8 install sheet Escape still exactly one back
{
    let backs = 0;
    const doc = keyDoc();
    const v = new AddToHomeView({ document: doc,
        onBack: () => { backs += 1; },
        window: null, navigator: { userAgent: "Android" },
        installPrompt: null });
    onScreen(v);
    escape(doc);
    check("8 install sheet Escape single back", backs === 1,
        String(backs));
}
// 9-10 admin + admin-reports Escape
{
    let backs = 0;
    const doc = keyDoc();
    const v = new ProtoAdminView({ document: doc,
        onBack: () => { backs += 1; },
        adminClient: { async getConfig() {
                return { ok: false }; } } });
    onScreen(v);
    escape(doc);
    check("9 proto-admin Escape=Back", backs === 1);
}
{
    let backs = 0;
    const doc = keyDoc();
    const v = new AdminReportsView({ document: doc,
        onBack: () => { backs += 1; },
        chatClient: { async listAdminReports() {
            return { ok: true, reports: [], hasMore: false };
        } } });
    onScreen(v);
    escape(doc);
    check("10 admin-reports Escape=Back", backs === 1);
}
// 11 admin-reports focus restored after refresh re-render
{
    const doc = keyDoc();
    const v = new AdminReportsView({ document: doc,
        onBack: () => {},
        chatClient: {
            async listAdminReports() {
                return { ok: true, reports: [],
                    hasMore: false }; },
            async listAdminReportClubs() { return null; } } });
    v.element.contains = () => true;
    v.element.querySelectorAll = () =>
        walk(v.element).filter((n) =>
            ["BUTTON", "INPUT", "SELECT"].includes(n.tagName));
    doc.activeElement = v.refreshButton;
    await v.refresh();
    await tick(20);
    check("11 refresh focus restored to new Refresh",
        v.refreshButton.focused === true);
}
// 12-13 branding drafts + admin render focus/scroll pins
{
    const admin = read("public/admin/index.html");
    check("12 branding unsaved colour drafts survive",
        /state\.brandColourDraft = \{\}/.test(admin) &&
        /state\.brandColourDraft\[c\.key\] = hex\.value/
            .test(admin) &&
        /Unsaved colour changes kept/.test(admin) &&
        /state\.brandColourDraft = \{\};\s*\n\s*toast\("Colours saved/
            .test(admin));
    check("13 admin silent render keeps focus + scroll",
        /const keepScroll = silent \? window\.scrollY : null/
            .test(admin) &&
        /el\.focus\(\{ preventScroll: true \}\)/.test(admin));
}
// 14-17 manifest / money OFF / legal / font pins
{
    const m = JSON.parse(read("public/manifest.webmanifest"));
    const missing = [...m.icons, ...m.screenshots]
        .map((x) => x.src)
        .filter((src) => {
            const rel = src.replace(/^\//, "public/");
            const b64 = rel.replace(/\/([^/]+)$/,
                "-b64/$1.b64");
            return !existsSync(path.join(root, rel)) &&
                !existsSync(path.join(root, b64));
        });
    check("14 manifest fullscreen + icons/screenshots present",
        m.display === "fullscreen" &&
        m.display_override.includes("standalone") &&
        m.orientation === "any" && missing.length === 0,
        missing.join(","));
    check("15 money OFF copy + legal placeholders honest",
        /deposits and payouts are off/.test(m.description) &&
        !/Sir\/legal fill|\[.*fill.*\]/.test(read("public/terms.html")) &&
        !/Sir\/legal fill|\[.*fill.*\]/.test(read("public/privacy.html")) && // Step445 zero brackets
        /120 seconds/.test(read("public/terms.html")) &&
        /labelled computer opponent/.test(read("public/terms.html")) &&
        /first 3 characters plus ###/
            .test(read("public/privacy.html")));
    const files = ["src/game3d/ui/SettingsView.js",
        "src/game3d/ui/RemainingScreens.js",
        "src/game3d/ui/TrustViews.js",
        "src/game3d/ui/ProtoAdminView.js",
        "src/game3d/ui/AdminReportsView.js",
        "public/admin/index.html"];
    check("16 no weight-900 in batch-E files",
        files.every((f) => !/font-weight:\s*900/.test(read(f))));
    check("17 no money-rail switch added",
        !/depositsEnabled\s*[:=]\s*true|payoutsEnabled\s*[:=]\s*true/
            .test(files.map(read).join("\n")));
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
