// Step421Loop pin: batch2 recheck FAIL loop fixes.
// Six real FAILs fixed; new-challenge tiers (server
// 1/5/25/100, Sir decision pending vs design 1/2/4/8/16)
// and search rated-range absence (FIFO honesty) are
// deliberate and untouched by this loop.
// Money OFF, masking first3+###, reconnect 120s kept.
import fs from "node:fs";

let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) =>
    fs.readFileSync(new URL(rel, import.meta.url), "utf8");
const remaining = read("../RemainingScreens.js");
const admin = read("../ProtoAdminView.js");
const deposit = read("../DepositView.js");
const login = read("../LoginView.js");
const chat = read("../ChatDrawer.js");

// Terms portrait: legal card scrolls itself, DONE in
// flow below it (never sticky over section text).
check("terms P legal card own scroll region",
    remaining.includes(
        ".px.p3d345-terms .p3d421-main>*{min-height:0;") &&
    remaining.includes("overflow-y:auto}") &&
    remaining.includes(
        "grid-template-rows:auto minmax(0,1fr) auto auto auto"));
check("terms P DONE static in flow, no float",
    remaining.includes(
        ".px.p3d345-terms .p3d421-donebar{position:static;"));
check("terms masking 120s facts kept",
    remaining.includes("first 3") &&
    remaining.includes("120 seconds") &&
    remaining.includes("Deposits and payouts are off"));

// Blocked landscape: Step426C (re-baselined Step438,
// 2026-12-27) stacked the actions full-width - the
// 3-across row wrapped READ TERMS AND PRIVACY. Pin the
// stacked column; money-OFF copy kept below.
check("blocked L actions stacked full-width (Step426C)",
    remaining.includes(
        ".px.p3d345-blocked .p3d345-actions{gap:6px;") &&
    remaining.includes("flex-direction:column;flex-wrap:nowrap}") &&
    remaining.includes(
        ".px.p3d345-blocked .p3d345-actions>*{min-height:40px;") &&
    remaining.includes("flex:none;width:100%}"));
check("blocked money OFF copy kept",
    remaining.includes("PAID PLAY IS PAUSED") &&
    remaining.includes("deposits and payouts ") &&
    remaining.includes("READ TERMS AND PRIVACY") &&
    remaining.includes("BACK TO THE LOBBY"));

// Admin landscape: absolute root so the PageNav inset
// ends the page above the dock + compact first fold.
check("admin root absolute for nav inset",
    admin.includes(
        ".px.p3d-admin{position:absolute;inset:0;min-height:0}"));
check("admin L compact slider/example fold",
    admin.includes(
        ".px.p3d-admin .p3d-admin__slider{min-height:24px;") &&
    admin.includes("feeExample(feePct)") &&
    admin.includes("Deposits and payouts stay off"));

// DepositPay landscape: compact columns, one-row foot
// scoped to the send step (ghost back), step 4 + note
// clear; deposits OFF honesty kept.
check("deposit-pay L one-row foot scoped to send step",
    deposit.includes(
        ".p3d-deposit__foot:has(> .p3d-deposit__ghost){flex-direction:row;") &&
    deposit.includes("width:100%;margin-left:0}"));
check("deposit-pay L compact steps/qr",
    deposit.includes(".px .p3d-deposit__demoqr{width:84px") &&
    deposit.includes(".px .p3d-deposit__step{min-height:27px"));
check("deposit money OFF honesty kept",
    deposit.includes("DEMO - DO NOT SEND") &&
    deposit.includes("Your balance changes only at step 4") &&
    deposit.includes("Back to wallet"));

// Form-errors landscape: wordmark clear of the two-line
// title, submit in fold with all errors showing.
check("register L wordmark above two-line title",
    login.includes(
        ".p3d-login__wordmark { bottom: 220px; }"));
check("register L compact rhythm for submit fold",
    login.includes("row-gap: 6px; padding-top: 4px;") &&
    login.includes("height: 40px; min-height: 40px;"));

// Player-card landscape: chips bordered (specificity
// over proto button reset), both rows fit the fold.
check("player-card chips bordered over proto reset",
    chat.includes(".px.p3d-drawer .p3d-profilecard__chip{") &&
    chat.includes("border:1px solid rgba(255,155,138,.45);"));
check("player-card L compact actions/chips",
    chat.includes(
        ".p3d-profilecard__action{min-height:38px") &&
    chat.includes(".p3d-profilecard__chip{min-height:36px") &&
    chat.includes("Report this message"));

console.log(`\nStep421LoopTest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
