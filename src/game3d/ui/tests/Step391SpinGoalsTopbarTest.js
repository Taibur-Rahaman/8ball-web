// STEP 391 — Spin/Goals topbar pill/bell wiring.
// Root cause (Step385B remaining): DailySpinView and
// StreakGoalsView rendered no top bar at all (74px padding
// void in the design topbar slot) because neither view was
// handed a balance/bell destination. Fix: both render the
// design top bar (mp-topbar / ms-topbar mirror); the pill
// is a Wallet button and the bell a Notifications button
// only when main3d hands in the real trust destinations
// (protoTopBar contract) — without a handler each stays a
// plain span, never a dead control. Balance is the server
// figure only (wallet read / refreshHud setBalances feed);
// unknown stays honest SOON (Step421A1, was dash). Money OFF unchanged: spin
// actions stay SOON/disabled, no rewards invented.
//
// Run: node src/game3d/ui/tests/Step391SpinGoalsTopbarTest.js

import fs from "node:fs";
import { DailySpinView } from "../MissingPages223Lazy.js";
import { StreakGoalsView } from "../MissingScreensLazy.js";
import { makeDocument, allText, walk }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else {
        failed += 1;
        console.log("  FAIL", label, detail ? `- ${detail}` : "");
    }
}
const byClass = (root, cls) => {
    const out = [];
    walk(root, (n) => {
        if (String(n.className || "").split(/\s+/)
            .includes(cls)) out.push(n);
    });
    return out;
};

console.log("\nSTEP391 SPIN/GOALS TOPBAR\n");

// A. Spin: pill -> Wallet, bell -> Notifications, real balance
{
    let wallet = 0, bell = 0;
    const view = new DailySpinView({
        document: makeDocument(),
        walletClient: {
            getMyWallet: async () => ({
                ok: true, wallet: { availableBalance: 12_400_000 } }) // Step454D real WalletClient shape
        },
        onWallet: () => { wallet += 1; },
        onNotifications: () => { bell += 1; },
        onFairPlay: () => {}
    });
    await view.refresh();
    const pill = byClass(view.element, "mp-bal")[0];
    const bellEl = byClass(view.element, "mp-bell")[0];
    check("A1 spin topbar present with brand",
        byClass(view.element, "mp-topbar").length === 1 &&
        allText(view.element).includes("8BALL"));
    check("A2 spin pill is a Wallet button, server balance",
        pill && pill.tagName === "BUTTON" &&
        pill.getAttribute("aria-label") === "Wallet" &&
        allText(pill).includes("12.40 USDT"),
        pill && allText(pill));
    check("A3 spin bell is a Notifications button",
        bellEl && bellEl.tagName === "BUTTON" &&
        bellEl.getAttribute("aria-label") ===
            "Notifications");
    pill.click(); bellEl.click();
    check("A4 spin pill/bell clicks reach destinations",
        wallet === 1 && bell === 1);
    const soon = [];
    walk(view.element, (n) => {
        if (n.tagName === "BUTTON" &&
            allText(n).includes("SOON")) soon.push(n);
    });
    check("A5 spin money actions still SOON/disabled",
        soon.length === 3 && soon.every((b) => b.disabled));
}

// B. Spin without destinations: plain spans, no dead buttons
{
    const view = new DailySpinView({
        document: makeDocument(),
        walletClient: {
            getMyWallet: async () => ({ ok: false })
        }
    });
    await view.refresh();
    const pill = byClass(view.element, "mp-bal")[0];
    const bellEl = byClass(view.element, "mp-bell")[0];
    check("B1 unwired spin pill is a span, honest SOON",
        pill && pill.tagName === "SPAN" &&
        allText(pill).includes("USDT · SOON"));
    check("B2 unwired spin bell is an aria-hidden span",
        bellEl && bellEl.tagName === "SPAN" &&
        bellEl.getAttribute("aria-hidden") === "true");
    view.setBalances({ usdt: "7.50" });
    const pill2 = byClass(view.element, "mp-bal")[0];
    check("B3 setBalances feed paints server figure",
        pill2 && allText(pill2).includes("7.50 USDT"),
        pill2 && allText(pill2));
}

// C. Goals: pill -> Wallet, bell -> Notifications
{
    let wallet = 0, bell = 0;
    const view = new StreakGoalsView({
        document: makeDocument(),
        leagueClient: {
            getStreak: async () => ({
                ok: true, streak: 3, best: 9, next: null })
        },
        profileClient: {
            getYourGame: async () => ({ ok: true, yourGame: {} }),
            getHistory: async () => ({ ok: true, history: [] })
        },
        onWallet: () => { wallet += 1; },
        onNotifications: () => { bell += 1; }
    });
    view.setBalances({ usdt: "42.00" });
    await view.refresh();
    const pill = byClass(view.element, "ms-bal")[0];
    const bellEl = byClass(view.element, "ms-bell")[0];
    check("C1 goals topbar present with brand",
        byClass(view.element, "ms-topbar").length === 1 &&
        allText(view.element).includes("8BALL"));
    check("C2 goals pill is a Wallet button, fed balance",
        pill && pill.tagName === "BUTTON" &&
        pill.getAttribute("aria-label") === "Wallet" &&
        allText(pill).includes("42.00 USDT"),
        pill && allText(pill));
    check("C3 goals bell is a Notifications button",
        bellEl && bellEl.tagName === "BUTTON" &&
        bellEl.getAttribute("aria-label") ===
            "Notifications");
    pill.click(); bellEl.click();
    check("C4 goals pill/bell clicks reach destinations",
        wallet === 1 && bell === 1);
    check("C5 goals still promise no reward",
        /no promised reward/.test(allText(view.element)));
}

// D. Goals without destinations: plain spans
{
    const view = new StreakGoalsView({
        document: makeDocument(),
        leagueClient: { getStreak: async () => ({ ok: false }) },
        profileClient: {
            getYourGame: async () => ({ ok: false }),
            getHistory: async () => ({ ok: false })
        }
    });
    await view.refresh();
    const pill = byClass(view.element, "ms-bal")[0];
    const bellEl = byClass(view.element, "ms-bell")[0];
    check("D1 unwired goals pill is a span, honest SOON",
        pill && pill.tagName === "SPAN" &&
        allText(pill).includes("USDT · SOON"));
    check("D2 unwired goals bell is an aria-hidden span",
        bellEl && bellEl.tagName === "SPAN" &&
        bellEl.getAttribute("aria-hidden") === "true");
}

// E. main3d hands both views the real trust destinations
//    and feeds both pills from refreshHud
{
    const main = fs.readFileSync(
        new URL("../../main3d.js", import.meta.url), "utf8");
    const spinBlock = main.slice(
        main.indexOf("new DailySpinView({"));
    const goalsBlock = main.slice(
        main.indexOf("new StreakGoalsView({"));
    check("E1 main3d wires spin pill/bell to trust doors",
        spinBlock.slice(0, 600).includes(
            "onWallet: trustWallet") &&
        spinBlock.slice(0, 600).includes(
            "onNotifications: trustNotifications"));
    check("E2 main3d wires goals pill/bell to trust doors",
        goalsBlock.slice(0, 700).includes(
            "onWallet: trustWallet") &&
        goalsBlock.slice(0, 700).includes(
            "onNotifications: trustNotifications"));
    check("E3 refreshHud feeds spin+goals pills",
        main.includes("dailySpinView.setBalances(") &&
        main.includes("streakGoalsView.setBalances("));
    check("E4 74px topbar voids removed",
        !fs.readFileSync(new URL(
            "../missingPages223Shared.js", import.meta.url),
            "utf8").includes(
            ".mp-wrap:has(.mp-grid--spin){padding-top:74px") &&
        !fs.readFileSync(new URL(
            "../missingScreensShared.js", import.meta.url),
            "utf8").includes(
            ".ms-screen-goals .ms-wrap{padding-top:74px"));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
