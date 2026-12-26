// Step426E cycle3 batch E trust/settings/admin/misc pin.
// Base step425-work. Screens vs Claude Final P/L:
// Settings Help Support Terms Privacy FairPlay Report
// History Replays Install EmptyStates FormErrors Admin
// Splash (14 x P+L; Privacy/Admin no board, FormErrors/
// EmptyStates single pattern board). Deliberate deltas
// kept: money OFF/SOON, masking first3+###, 120s, DONE
// not ACCEPT, demo-beta legal, no alerts bullet.
// Run: node src/game3d/ui/tests/Step426ETrustSettingsTest.js
import fs from "node:fs";
import { makeDocument, allText, walk }
    from "./ProgressionUiTestSupport.js";
import { fairPlaySections } from "../FairPlayView.js";
import LoginView from "../LoginView.js";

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
const remaining = src("../RemainingScreens.js");
const trust = src("../trustShared.js");
const fair = src("../FairPlayView.js");
const admin = src("../ProtoAdminView.js");
const splash = src("../missingPages223Shared.js");
const home = src("../HomeView.js");
const lobby = src("../LobbyView.js");
const glossy = src("../glossyIcons.js");

// 1 Support geometry: 48px pitch, SEND at portrait foot
check("1 support rows 48px + card gap 2 (design pitch)",
    remaining.includes(
        ".px.p3d345-support .p3d345-row{min-height:48px}") &&
    remaining.includes(
        ".px.p3d345-support .p3d345-card{gap:2px"));
check("1 support SEND margin-top auto portrait",
    /max-width:699px\)\{\s*\.px\.p3d345-support \.p3d421-cols\{flex:1/.test(remaining) &&
    remaining.includes(
        ".px.p3d345-support .p3d345-send{margin-top:auto}"));
check("1 support shield note + small grey sec head",
    remaining.includes("p3d345-note-icon") &&
    !remaining.includes("innerHTML") &&
    remaining.includes(
        ".px.p3d345-support .sec .h{font:700 11px/1"));

// 2 Upright design titles (Help/Settings stay italic)
check("2 support/terms/history/report titles upright",
    remaining.includes(
        ".px.p3d345-support .ptitle>.h,") &&
    trust.includes(".px.p3d-trust-history .ptitle>.h,") &&
    trust.includes(".px.p3d-trust-report .ptitle>.h{font-style:normal}"));
check("2 fair-play + install titles upright",
    !/\.p3d-fair__title\{[^}]*italic/.test(fair) &&
    trust.includes(
        ".px .h.p3d-trust__sheet-title{font-style:normal}"));
check("2 help title not forced upright (board italic)",
    !trust.includes(".px.p3d-trust-help .ptitle>.h"));

// 3 Help landscape withdrawal row in fold
check("3 help L compact FAQ rows 42 + answer pad 8",
    trust.includes("Step426E cycle3") &&
    /\.px\.p3d-trust-help \.p3d-trust__faq \.p3d-trust__row,/.test(trust) &&
    trust.includes("min-height:42px;padding:6px 2px") &&
    trust.includes("padding:0 2px 8px;font-size:13px"));

// 4 FairPlay fee two decimals, adds up
{
    const fee = fairPlaySections().find((s) => s.id === "fee");
    check("4 fee rows 2.00/0.20/1.80 USDT",
        fee.sum.map((r) => r.value).join("|") ===
            "2.00 USDT|0.20 USDT|1.80 USDT",
        fee.sum.map((r) => r.value).join("|"));
    check("4 120s deliberate kept",
        fairPlaySections().some((s) =>
            s.title.includes("120 to come back")));
}

// 5 FormErrors: confirm flagged beside short password
{
    const view = new LoginView({
        document: makeDocument(),
        authClient: {
            async login() { return { ok: false }; },
            async register() { return { ok: false }; },
            async googleStatus() {
                return { ok: true, enabled: true };
            },
            async facebookStatus() {
                return { ok: true, enabled: false };
            }
        },
        onForgot: () => {}, onRegistered: () => {},
        onBack: () => {}
    });
    view.showRegister();
    view.regUsernameInput.value = "ab!";
    view.regEmailInput.value = "not-an-email";
    view.regPasswordInput.value = "short";
    view.regConfirmInput.value = "different";
    const problems = view._registerProblems();
    check("5 all four boxes flagged at once",
        Boolean(problems.username && problems.email &&
            problems.password && problems.confirm),
        JSON.stringify(problems));
    check("5 confirm sentence is the mismatch one",
        /don't match/.test(problems.confirm || ""));
}

// 6 Install: one-line L title, Not now sentence case
check("6 install L title 20px nowrap + Not now case",
    trust.includes(
        ".px .h.p3d-trust__sheet-title{font-size:20px;white-space:nowrap}") &&
    trust.includes(".px .p3d-trust__not-now.b{text-transform:none;"));

// 7 Admin buttons unclipped rounded; money stays off
check("7 admin .b clip none radius 14",
    admin.includes(
        ".px.p3d-admin .b{clip-path:none;border-radius:14px}") &&
    admin.includes("deposits stay off"));

// 8 Terms DONE at landscape side foot; Splash untouched
check("8 terms DONE stays in flow (auto pushed it out)",
    !remaining.includes(
        ".px.p3d345-terms .p3d421-donebar{margin-top:auto}"));
check("8 splash bar/connect/legal geometry kept",
    splash.includes(".mp-splash__bar{position:absolute;left:50%;") &&
    splash.includes("bottom:89px;width:220px") &&
    splash.includes("Demo beta") === false); // copy in view

// 9 Sir list 11/12: Settings correct; gear icon P+L
// Claude ring gear, not feather cog, visible both ways.
check("9 gear ring+inner+teeth shared Home+Lobby (step429)",
    glossy.includes('r="6.4"/><circle cx="12" cy="12" r="2.2"') &&
    home.includes("SETTINGS_GEAR_SVG") &&
    lobby.includes("settings: SETTINGS_GEAR_SVG") &&
    !glossy.includes("M19.4 15a1.65"));
check("9 gear visible portrait and landscape",
    (home.match(/\.fh \.fh-gear\{display:flex\}/g) || [])
        .length >= 2 &&
    home.includes('ariaLabel: "Settings"'));

console.log(`\nStep426ETrustSettingsTest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
