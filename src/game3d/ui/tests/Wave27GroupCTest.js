// ============================================================
// WAVE 27 GROUP C - fair play / limits / muted-blocked +
// deposit/withdraw DESIGN-ONLY screens (merged prototype
// T1-T4, W1-W3)
// ============================================================
//
// The pins that matter most: while deposits/payouts are off,
// the design screens make NO payment call, show NO real
// address and NO QR code, disable every payment control, and
// label the demo top-up DEMO. Blocked is the server's real
// list; muted and the unbacked limits are honest empty/SOON
// states, never invented data.
//
// Run: node src/game3d/ui/tests/Wave27GroupCTest.js

import { readFileSync } from "node:fs";
import DepositView, { DESIGN_ADDRESS } from "../DepositView.js";
import WithdrawView from "../WithdrawView.js";
import LimitsView from "../LimitsView.js";
import FairPlayView from "../FairPlayView.js";
import MutedBlockedView, { blockedWhen } from "../MutedBlockedView.js";
import SettingsView from "../SettingsView.js";
import WalletPanel from "../WalletPanel.js";
import { toBalanceModel, toHistoryModel } from "../../../wallet/WalletModel.js";
import {
    makeDocument, allText, findByClass, walk
} from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
}
const section = (t) => console.log(`\n  -- ${t} --\n`);
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const tick = () => new Promise((r) => setTimeout(r, 0));

function doc() {
    const d = makeDocument();
    const make = d.createElement.bind(d);
    d.createElement = (tag) => {
        const n = make(tag);
        if (!n.dataset) n.dataset = {};
        n.value = "";
        return n;
    };
    if (!d.body) d.body = d.createElement("body");
    d.activeElement = null;
    d.listeners = {};
    d.addEventListener = (t, f) => { d.listeners[t] = f; };
    d.removeEventListener = (t) => { delete d.listeners[t]; };
    return d;
}
const buttons = (root) => {
    const out = [];
    walk(root, (n) => { if (n.tagName === "BUTTON") out.push(n); });
    return out;
};
const bySurface = (root, id) => {
    let found = null;
    walk(root, (n) => {
        if (n.getAttribute && n.getAttribute("data-surface") === id) found = n;
    });
    return found;
};

console.log("\nWAVE 27 GROUP C\n");

// ------------------------------------------------------------
section("A. deposit design-only (W1/W2)");
{
    const calls = [];
    const client = {
        createDeposit: async (...a) => { calls.push(["create", ...a]); },
        getDeposit: async (...a) => { calls.push(["get", ...a]); }
    };
    let demo = 0;
    const view = new DepositView({
        doc: doc(), client, designOnly: true,
        onDemoTopup: async () => { demo += 1; }
    });
    view.mount(null);
    const text = allText(view.element);
    check("A1 DEPOSIT SOON banner, design only",
        text.includes("Deposit soon") && text.includes("Design only") &&
        text.includes("Real deposits are off"));
    // RE-BASELINED 2026-12-20 (Step214 reconcile):
    // FinalDeposit order is AMOUNT -> PAY WITH, and the
    // SOON screen must not promise any coin/network rail
    // while deposits are OFF.
    check("A2 amount then pay-with, no rail promised, SOON order",
        text.indexOf("Amount") > -1 &&
        text.indexOf("Amount") < text.indexOf("Pay with") &&
        text.includes("Coins and networks are not decided yet") &&
        !/TRC-20|BEP-20|ERC-20|Polygon|Solana/.test(text) &&
        text.includes("Minimum"));
    const lockedBtns = buttons(view.element).filter((b) =>
        !["demo-topup", "design-next"].includes(
            b.getAttribute("data-surface")) &&
        !allText(b).includes("Back to wallet"));
    check("A3 every payment control is disabled",
        lockedBtns.length > 5 && lockedBtns.every((b) => b.disabled === true),
        lockedBtns.map((b) => allText(b)).join("|"));
    check("A4 demo top-up is labelled DEMO",
        bySurface(view.element, "demo-topup") &&
        allText(bySurface(view.element, "demo-topup")).includes("DEMO"));
    bySurface(view.element, "demo-topup").click();
    await tick();
    check("A5 demo button calls only the demo callback", demo === 1);
    await view.open(null);
    await view.poll();
    check("A6 open()/poll() make no client call in design mode",
        calls.length === 0, JSON.stringify(calls));

    bySurface(view.element, "design-next").click();
    const sendText = allText(view.element);
    // RE-BASELINED Step357b: send screen copy - masked
    // demo address, do-not-send, track steps, server credit.
    check("A7 send-and-track screen with masked demo address",
        sendText.includes("Send USDT · SOON") &&
        sendText.includes(DESIGN_ADDRESS) &&
        sendText.includes("DEMO - DO NOT SEND") &&
        sendText.includes("do not send anything") &&
        sendText.includes("Track it") &&
        sendText.includes("Waiting for your payment") &&
        sendText.includes("Added to your balance") &&
        sendText.includes("server has confirmed"));
    let canvases = 0;
    walk(view.element, (n) => { if (n.tagName === "CANVAS") canvases += 1; });
    check("A8 no QR canvas is drawn", canvases === 0);
    check("A9 copy address is disabled",
        buttons(view.element).some((b) =>
            allText(b).includes("Copy address") && b.disabled === true));
    check("A10 still no client call after both screens", calls.length === 0);

    const noDemo = new DepositView({ doc: doc(), designOnly: true });
    noDemo.mount(null);
    check("A11 no demo button when the demo gateway is not wired",
        bySurface(noDemo.element, "demo-topup") === null);
}

// ------------------------------------------------------------
section("B. withdraw design-only (W3)");
{
    const calls = [];
    const client = {
        listDestinations: async () => { calls.push("dest"); return { ok: true, destinations: [] }; },
        listWithdrawals: async () => { calls.push("list"); return { ok: true, withdrawals: [] }; },
        addDestination: async () => { calls.push("add"); },
        requestWithdrawal: async () => { calls.push("req"); },
        cancelWithdrawal: async () => { calls.push("cancel"); }
    };
    const d = doc();
    const view = new WithdrawView({
        doc: d, client, designOnly: true, availableUnits: 12_500_000
    });
    view.mount(d.createElement("div"));
    const text = allText(view.element);
    check("B1 WITHDRAW SOON banner, design only",
        text.includes("Withdraw soon") && text.includes("Real payouts are off"));
    check("B2 real available balance, no invented fee",
        text.includes("Available: 12.50 USDT") /* Step328 Batch E */ &&
        text.includes("Shown before you confirm") &&
        !/1\.00 USDT/.test(text));
    check("B3 status steps, prototype order",
        text.includes("Requested") && text.includes("Under review") &&
        text.includes("Sent on chain") && text.includes("Done"));
    // RE-BASELINED Step357b (mandatory money-OFF triage):
    // every payment control is disabled EXCEPT the Review
    // preview opener + Back. Clicking Review opens only a
    // SOON sheet whose Confirm stays disabled, no address/
    // rail/fee promised, and (B6) no client call is made.
    const lockedBtns = buttons(view.element).filter((b) =>
        !allText(b).includes("Back to wallet") &&
        b.getAttribute("data-surface") !== "withdraw-review-soon");
    const reviewBtn = bySurface(view.element, "withdraw-review-soon");
    check("B4 every payment control disabled, Review is preview-only",
        lockedBtns.length > 4 &&
        lockedBtns.every((b) => b.disabled === true) &&
        reviewBtn !== null && reviewBtn.disabled === false &&
        allText(reviewBtn).includes("SOON"));
    reviewBtn.click();
    const sheetText = allText(view.element);
    const confirmBtn = bySurface(view.element, "withdraw-confirm-soon");
    check("B4b confirm sheet: confirm disabled, payouts off, no rail promised",
        confirmBtn !== null && confirmBtn.disabled === true &&
        sheetText.includes("Payouts are off") &&
        sheetText.includes("No address saved") &&
        sheetText.includes("Not open yet") &&
        sheetText.includes("Shown before you confirm") &&
        calls.length === 0);
    buttons(view.element)
        .find((b) => allText(b).includes("Go back and edit")).click();
    check("B4c sheet closes back to the locked screen",
        bySurface(view.element, "withdraw-confirm-soon") === null);
    let addrDisabled = false;
    walk(view.element, (n) => {
        if (n.tagName === "INPUT") addrDisabled = n.disabled === true;
    });
    check("B5 address input is disabled and empty", addrDisabled);
    await view.refresh();
    await view.submit("10");
    await view.addAddress("Txxx");
    await view.cancel("x");
    check("B6 no client call from any design-mode path", calls.length === 0,
        JSON.stringify(calls));
}

// ------------------------------------------------------------
section("C. muted and blocked (T4)");
{
    let blocks = [
        { username: "Rafiq_88", blockedAt: new Date(Date.now() - 86_400_000).toISOString() }
    ];
    const unblocked = [];
    const client = {
        listBlocks: async () => ({ ok: true, blocks }),
        unblockUser: async (u) => {
            unblocked.push(u);
            blocks = blocks.filter((b) => b.username !== u);
            return { ok: true };
        }
    };
    const view = new MutedBlockedView({ doc: doc(), client });
    view.open("blocked");
    await tick(); await tick();
    let text = allText(view.element);
    check("C1 blocked list is the server's, with when",
        text.includes("1 blocked") && text.includes("Rafiq_88") &&
        text.includes("since yesterday"));
    check("C2 honest scope: chat hidden, matchmaking not claimed",
        text.includes("does not stop matchmaking"));
    buttons(view.element).find((b) => allText(b) === "Unblock").click();
    await tick(); await tick();
    text = allText(view.element);
    check("C3 unblock calls the client and re-reads the list",
        unblocked.join() === "Rafiq_88" && text.includes("Nobody blocked"));

    view.setTab("muted");
    text = allText(view.element);
    // RE-BASELINED Step357b: muted is device-local now,
    // honest empty state with how to mute, scope stated.
    check("C4 muted tab is an honest empty state",
        text.includes("Nobody muted") &&
        text.includes("0 muted on this device") &&
        text.includes("choose Mute") &&
        text.includes("on this device only"));

    const broken = new MutedBlockedView({
        doc: doc(),
        client: { listBlocks: async () => ({ ok: false, reason: "NETWORK" }) }
    });
    broken.open("blocked");
    await tick(); await tick();
    check("C5 a failed load is never dressed as nobody blocked",
        allText(broken.element).includes("Couldn't load") &&
        !allText(broken.element).includes("Nobody blocked"));
    check("C6 blockedWhen words",
        blockedWhen(new Date().toISOString()) === "today" &&
        blockedWhen("not a date") === "");
}

// ------------------------------------------------------------
section("D. limits and time check (T2)");
{
    const client = {
        getLimits: async () => ({ ok: true, limit: null, pending: null, usage: null }),
        getSession: async (minutes) => minutes === 1440
            ? { ok: true, minutes, stakedUnits: 9_000_000,
                paidOutUnits: 5_800_000, netUnits: -3_200_000 }
            : { ok: false },
        setLimit: async () => ({ ok: false }),
        removeLimit: async () => ({ ok: false })
    };
    let previewed = 0;
    const view = new LimitsView({
        doc: doc(), client, depositsEnabled: false,
        onPreviewTimeCheck: () => { previewed += 1; }
    });
    view.mount(null);
    await view.load();
    const text = allText(view.element);
    check("D1 title and last-24-hours server figures",
        text.includes("LIMITS AND TIME CHECK") &&
        text.includes("LAST 24 HOURS") && text.includes("-3.2 USDT") &&
        text.includes("wins and losses together"));
    check("D2 deposits-off note on the real deposit limit",
        text.includes("Deposits are off now"));
    // RE-BASELINED Step357b: LOSS/HIGHEST/SELF-EXCLUSION
    // SOON buttons disabled; TAKE A BREAK start opens only
    // a SOON preview sheet (confirm disabled, no API).
    const soonBtns = buttons(view.element)
        .filter((b) => b.getAttribute("data-soon"));
    const breakBtn = soonBtns.find((b) =>
        b.getAttribute("data-soon") === "TAKE A BREAK");
    check("D3 unbacked limits are SOON and disabled / preview-only",
        ["LOSS LIMIT", "HIGHEST TABLE", "TAKE A BREAK", "SELF-EXCLUSION"]
            .every((label) => text.includes(label)) &&
        soonBtns.filter((b) => b !== breakBtn)
            .every((b) => b.disabled === true) &&
        breakBtn !== undefined &&
        allText(breakBtn).includes("SOON"));
    breakBtn.click();
    const breakText = allText(view.element);
    check("D3b break sheet is a SOON preview, confirm disabled",
        /not available yet|Not available yet|SOON/.test(breakText) &&
        buttons(view.element).some((b) =>
            /SOON/.test(allText(b)) && b.disabled === true &&
            b !== breakBtn));
    bySurface(view.element, "preview-time-check").click();
    check("D4 preview the time check is wired", previewed === 1);
}

// ------------------------------------------------------------
section("E. fair play footer + entry points (T1)");
{
    const went = [];
    const view = new FairPlayView({
        doc: doc(),
        onReport: () => went.push("report"),
        onLimits: () => went.push("limits")
    });
    view.open();
    const text = allText(view.element);
    check("E1 hero claim, prototype wording",
        text.includes("Skill decides every match") &&
        text.includes("No device can decide a winner"));
    check("E2 no invented daily-spin odds", !/Daily spin odds/.test(text));
    view.actionButtons.limits.click();
    check("E3 limits door closes the page and reports", went.join() === "limits" && !view.isOpen);

    const trust = [];
    const settings = new SettingsView({
        document: doc(),
        onNavigateTrust: (id) => trust.push(id)
    });
    const sText = allText(settings.element);
    // RE-BASELINED Step357b: safety rows live under Play/
    // Account - Fair play, Limits, Muted and blocked.
    check("E4 settings safety section, prototype rows",
        sText.includes("Fair play") &&
        sText.includes("Limits and time check") &&
        sText.includes("Muted and blocked") &&
        sText.includes("People you muted or blocked"));
    settings._controls["trust-muted"].click();
    check("E5 settings row reports its id", trust.join() === "muted");

    const main = read("../../main3d.js");
    // RE-BASELINED 2026-12-20 (Step 213): Settings'
    // onNavigateTrust is now a block - help/add-to-home go to
    // the Step 213 pages, everything else still reaches
    // openTrustPage(id); fair-play/limits/muted routing in
    // the lobby handler is unchanged.
    // Step345: settings trust routing also carries
    // account/blocked/terms/support (window widened).
    check("E6 main3d routes fair-play/limits/muted + settings",
        /id === "fair-play" \|\| id === "limits"/.test(main) &&
        /onNavigateTrust: \(id\) => \{[\s\S]{0,500}?openTrustPage\(id\);/.test(main) &&
        main.includes('id === "account"') &&
        main.includes('id === "blocked"') &&
        /new MutedBlockedView/.test(main));
    const drawer = read("../NavDrawer.js");
    check("E7 menu carries the three trust entries",
        drawer.includes('"fair-play", "FAIR PLAY"') &&
        drawer.includes('"limits", "LIMITS AND TIME CHECK"') &&
        drawer.includes('"muted", "MUTED AND BLOCKED"'));
}

// ------------------------------------------------------------
section("F. wallet: design screens + demo gateway only");
{
    const calls = [];
    const client = {
        demoTopup: async (units) => { calls.push(["demo", units]); return { ok: true }; },
        createDeposit: async () => { calls.push(["create"]); },
        requestWithdrawal: async () => { calls.push(["withdraw"]); },
        getMyWallet: async () => ({ ok: false })
    };
    const panel = new WalletPanel({ doc: doc(), client });
    panel.setMoneyRails({
        depositsEnabled: false, payoutsEnabled: false,
        demoTopupEnabled: true
    });
    panel.render({
        balance: toBalanceModel({
            availableBalance: 5_000_000, lockedBalance: 0,
            totalBalance: 5_000_000
        }),
        history: toHistoryModel([])
    });
    const depView = panel.openDeposit();
    check("F1 deposits off: design view, no client handed over",
        depView.designOnly === true && depView.client === null);
    bySurface(depView.element, "demo-topup").click();
    await tick(); await tick();
    check("F2 demo top-up uses the existing demo gateway only",
        JSON.stringify(calls) === JSON.stringify([["demo", 10_000_000]]),
        JSON.stringify(calls));
    depView.onBack();
    const witView = panel.openWithdraw();
    check("F3 payouts off: design view, no client handed over",
        witView.designOnly === true && witView.client === null &&
        allText(witView.element).includes("Withdraw soon"));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
