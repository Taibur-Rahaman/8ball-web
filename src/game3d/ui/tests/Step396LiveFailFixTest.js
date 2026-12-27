// STEP 396 — live-recheck FAIL fixes (head 0ce529b1, wide).
// 1 logout sticky overlay, 2 featured shelf stack, 3 pill
// "USDT +", 4 Wallet trap, 5 Cues BUY-SOON dark, 6 notif
// U2039 glyph, 7 wide FINE AIM edge clip, 8 Settings align.
// Money OFF throughout: SOON stays disabled, no door opens.
// Run: node src/game3d/ui/tests/Step396LiveFailFixTest.js
import fs from "node:fs";
import ProfileView from "../ProfileView.js";
import { protoPage, protoTopBar } from "../protoPage.js";
import {
    makeDocument, makeProfileClient, findByClass
} from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else {
        failed += 1;
        console.log("  FAIL", label, detail ? `- ${detail}` : "");
    }
}
const read = (rel) =>
    fs.readFileSync(new URL(rel, import.meta.url), "utf8");

console.log("\nSTEP396 LIVE FAIL FIXES\n");

// 1+2 Profile: foot in scroll body, shelf 3-col row.
{
    const view = new ProfileView({
        profileClient: makeProfileClient(),
        document: makeDocument(),
        onNavigate: () => {},
        onLogout: () => {}
    });
    check("1a logout foot inside scroll body (loading)",
        view.footEl.parentNode === view.bodyEl &&
        view.bodyEl.children.at(-1) === view.footEl);
    await view.refresh();
    check("1b logout foot last in body after render",
        view.footEl.parentNode === view.bodyEl &&
        view.bodyEl.children.at(-1) === view.footEl &&
        view.logoutButton.textContent === "LOG OUT");
    const src = read("../ProfileView.js");
    check("1c foot static, not sticky/fixed",
        src.includes(".px.p3d-profile .p3d-profile__foot" +
            "{position:static;"));
    check("2 featured shelf explicit 3-column row",
        src.includes("grid-template-columns:" +
            "repeat(3,minmax(0,1fr))") &&
        src.includes(".p3d-badges__shelf"));
    const shelf = findByClass(view.element,
        "p3d-badges__shelf")[0];
    check("2b shelf renders 3 slots",
        Boolean(shelf) && shelf.children.length === 3);
}

// 3 Topbar pill: SOON default, plus only with real amount.
{
    const doc = makeDocument();
    const bar = protoTopBar(doc, { onWallet: () => {} });
    check("3a unknown balance reads USDT SOON",
        bar.usdtText.textContent === "USDT · SOON",
        bar.usdtText.textContent);
    const plus = findByClass(bar.element, "pplus")[0];
    check("3b plus hidden while unknown",
        Boolean(plus) && plus.style.display === "none");
    bar.setBalances({ usdt: "10.00" });
    // Step438 (2026-12-27): Step425A - pill reads
    // "Demo 10.00 USDT" until BOTH rails open (default demo).
    check("3c real amount shows Demo-labelled, plus returns",
        bar.usdtText.textContent === "Demo 10.00 USDT" &&
        plus.style.display === "");
    bar.setBalances({ usdt: "USDT" });
    check("3d bare USDT falls back to SOON, plus hides",
        bar.usdtText.textContent === "USDT · SOON" &&
        plus.style.display === "none");
}

// 4 Wallet trap: lazy back visible + logo Home.
{
    const main = read("../../main3d.js");
    const walletAt = main.indexOf(
        "const walletPanel = createLazyView({");
    check("4a wallet lazy view keeps Back visible",
        walletAt > 0 &&
        main.slice(walletAt, walletAt + 400)
            .includes("hideBackButton: false"));
    const wallet = read("../WalletPanel.js");
    check("4b wallet wires logo Home + back to lobby",
        wallet.includes("onHome: () => {") &&
        wallet.includes("this._closeSubView();"));
    const doc = makeDocument();
    let homes = 0;
    const page = protoPage(doc, {
        title: "Wallet",
        onBack: () => {},
        onHome: () => { homes += 1; }
    });
    check("4c brand is a Home button when wired",
        page.brand.getAttribute("role") === "button" &&
        page.brand.getAttribute("aria-label") === "Home");
    page.brand.click();
    check("4d brand click navigates Home", homes === 1);
    const plain = protoPage(makeDocument(),
        { title: "X", onBack: () => {} });
    check("4e unwired brand stays plain text",
        plain.brand.getAttribute("role") !== "button");
}

// 5 Cues BUY-SOON readable gold, still disabled.
{
    const cue = read("../CueShop.js");
    check("5a soon class on edition + row buttons",
        (cue.match(/p3d-cue__action--soon/g) || []).length >= 3);
    check("5b soon style gold/dark-ink like Avatars hero",
        cue.includes(".p3d-cue__action--soon.p3d-btn:disabled{") &&
        cue.includes("linear-gradient(180deg,#ffe27a,#f7d250)") &&
        cue.includes("color:#141005"));
    check("5c soon preview door, sheet confirm disabled SOON (Step421D1)",
        cue.includes("previewSkin") &&
        cue.includes("buy.disabled = this.busy || previewOnly"));
}

// 6 Chevron literal everywhere CSS content, title guard.
{
    for (const [label, rel] of [
        ["Notifications", "../NotificationsView.js"],
        ["protoPage", "../protoPage.js"],
        ["arenaTheme", "../arenaTheme.js"],
        ["Clubs", "../ClubsView.js"],
        ["Friends", "../FriendsView.js"],
        ["missingScreens", "../missingScreensShared.js"]]) {
        const s = read(rel);
        check(`6 ${label} back glyph literal, no 2039 text`,
            (s.includes('content:"‹"') ||
                s.includes('content: "‹"')) &&
            !s.includes("2039"));
    }
    const chal = read("../ChallengesBoard.js");
    check("6c challenges countdown glyph literal too",
        chal.includes('content:"⏱ "') &&
        !chal.includes("23F1"));
    const notif = read("../NotificationsView.js");
    check("6b notifications title cannot slide under back",
        notif.includes(".px.p3d-notifications .ptitle .bk" +
            "{flex:none}") &&
        notif.includes("text-overflow:ellipsis"));
}

// 7 Wide FINE AIM inset; P/L spec slots untouched.
{
    const arena = read("../arenaTheme.js");
    check("7a wide fineaim inset from edge",
        arena.includes("#app .p3d-fineaim{left:max(44px,"));
    check("7b portrait chat slot 88/106 kept (Step385)",
        arena.includes("#app .px.p3d-hud .p3d-strip{" +
            "left:88px!important;right:106px!important"));
    check("7c landscape fineaim spec left kept",
        arena.includes("#app .p3d-fineaim{left:44px;" +
            "bottom:70px;height:92px}"));
}

// 8 Settings wide one-edge alignment, P/L untouched.
{
    const set = read("../SettingsView.js");
    const wideAt = set.indexOf("/* Step382 wide");
    const wide = set.slice(wideAt);
    check("8a wide rows/sections one left-right edge",
        wide.includes(".px.p3d-settings .p3d-settings__row{") &&
        wide.includes("width:100%;box-sizing:border-box;" +
            "margin-left:0;"));
    check("8b alignment scoped to min-width:1000px block",
        wide.includes("@media (min-width:1000px){") &&
        set.indexOf("Step396: one left/right edge") >
            set.indexOf("@media (min-width:1000px){",
                wideAt));
}

console.log(`\nStep396: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
