// ============================================================
// WAVE 27 ROUND 4: hamburger / admin copy / sign-in clip
// Run: node src/game3d/ui/tests/Wave27Round4Test.js
//
// Live recheck 18 Dec 2026 01:25 +06 (head f1abea57):
//  1 top-left hamburger produced no visible change. Root
//    cause: NavDrawer reused ChatDrawer's p3d-drawer class,
//    so ChatDrawer's .px.p3d-drawer:not(--open){display:none}
//    hid the menu even after show() added --show.
//  2 admin non-admin state exposed an internal grant script.
//  3 sign-in panel SIGN IN button clipped by viewport:
//    centred flex column + overflow, unreachable by scroll.
// Geometry verified by headless screenshots
// (hidden_files/wave27-round4-qa/); these pin the contract.
// ============================================================

import { readFileSync } from "node:fs";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
const read = (rel) => readFileSync(
    new URL(rel, import.meta.url), "utf8");
const nav = read("../NavDrawer.js");
const chat = read("../ChatDrawer.js");
const login = read("../LoginView.js");
const admin = read("../../../../public/admin/index.html");

console.log("\nWAVE 27 ROUND 4\n");

// ---- 1 hamburger menu actually opens ----
check("A1 NavDrawer no longer shares ChatDrawer class",
    !nav.includes('"px ly dr L p3d-drawer"') &&
    nav.includes('"px ly dr L p3d-navdrawer"') &&
    chat.includes(".px.p3d-drawer:not(.p3d-drawer--open)"));
check("A2 compound state rules: hidden default, flex show",
    nav.includes(
        ".px.p3d-navdrawer:not(.p3d-navdrawer--show) " +
        "{ display: none; }") &&
    nav.includes(
        ".px.p3d-navdrawer.p3d-navdrawer--show " +
        "{ display: flex; }"));
check("A3 show/close toggle the show class",
    nav.includes('"px ly dr L p3d-navdrawer p3d-navdrawer--show"') &&
    nav.includes('this.element.className = "px ly dr L p3d-navdrawer"'));
check("A4 scrim (outside) click closes",
    nav.includes("scrim.addEventListener(\"click\", " +
        "() => this.close())"));
check("A5 close button closes",
    nav.includes('ariaLabel: "Close menu"') &&
    nav.includes("on: { click: () => this.close() }"));
check("A6 Escape closes only while open",
    nav.includes('doc.addEventListener("keydown"') &&
    nav.includes('this.open && event') &&
    nav.includes('event.key === "Escape"'));

// ---- 2 admin copy is user-facing ----
check("B1 no internal script/path in admin page",
    !admin.includes("grant-admin") &&
    !admin.includes("scripts/"));
check("B2 non-admin message tells user what to do",
    admin.includes("This account is not a platform admin. " +
        "Sign out and sign in with the platform-admin " +
        "account"));
check("B3 sign-out path kept (logout link + handler)",
    admin.includes('id="logout">Sign out</a>') &&
    admin.includes('$("#logout").addEventListener'));

// ---- 3 sign-in panel fits / scrolls ----
check("C1 card uses safe-center, scrollable, min-height 0",
    login.includes(".p3d-login__card {") &&
    login.includes("justify-content: safe center;") &&
    login.includes("overflow-y: auto;") &&
    login.includes("min-height: 0;"));
check("C2 card children never shrink/clip",
    login.includes(".p3d-login__card > * { flex: none; }"));
check("C3 unsafe inline center removed, class applied",
    login.includes('"c scy p3d-login__card"') &&
    !login.includes('card.style.justifyContent = "center"'));

// Step328 Batch A moved these caps from inline styles into the
// screen-scoped CSS (same contract, new home).
check("C5 login root capped at viewport height",
    login.includes(".px.ly.pg.p3d-login {") &&
    login.includes("height: 100%;") &&
    login.includes("max-height: 100%;") &&
    login.includes("overflow: hidden;"));
// Step343 re-baseline: Step337 auth grid replaced the old
// rows; the capped-row contract is stronger now - portrait
// sign-in/register both carry minmax(0, 1fr) before the
// footer, card scrolls (overflow-y auto), landscape uses
// safe-center / register start so nothing centre-clips.
check("C4 grid row capped so card can scroll",
    login.includes(
        "grid-template-rows: repeat(9, auto) minmax(0, 1fr) auto") &&
    login.includes(
        "grid-template-rows: repeat(13, auto) minmax(0, 1fr) auto") &&
    login.includes("align-content: safe center;") &&
    login.includes("align-content: start;"));

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
