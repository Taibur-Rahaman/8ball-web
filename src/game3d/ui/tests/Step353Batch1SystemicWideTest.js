// Step353 batch 1: systemic chrome + WIDE.
// Portrait proto topbar (brand/balance/bell) + icon-only
// back on protoPage and hand-built .pt pages; 1100px shell
// killed; Ranks/Shop/Wallet/Profile/Clubs/Home/carousel
// wide fixes. Pins are source + behaviour, geometry is
// measured in step353-qa-batch1 screenshots/metrics.
// Run: node src/game3d/ui/tests/Step353Batch1SystemicWideTest.js
import { readFileSync } from "node:fs";
import { protoPage } from "../protoPage.js";
import { makeDocument, walk, allText } from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`); }
}
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const byClass = (root, cls) => {
    let hit = null;
    walk(root, (n) => {
        if (!hit && String(n.className || "")
            .split(/\s+/).includes(cls)) hit = n;
    });
    return hit;
};

console.log("\nSTEP 353 BATCH 1 SYSTEMIC + WIDE\n");

// A. protoPage chrome behaviour.
{
    const doc = makeDocument();
    let bells = 0, backs = 0;
    const page = protoPage(doc, {
        title: "Wallet", backLabel: "Back",
        onBack: () => { backs += 1; },
        onWallet: () => {},
        onNotifications: () => { bells += 1; }
    });
    check("A1 top bar row with brand + wallet + bell",
        !!byClass(page.root, "ptop") &&
        !!byClass(page.root, "pbrand") &&
        !!page.bellButton);
    check("A2 bell labelled Notifications and wired",
        page.bellButton.getAttribute("aria-label") ===
            "Notifications");
    page.bellButton.click();
    check("A3 bell tap reaches caller", bells === 1);
    check("A4 back icon-only: sr label, aria-label kept",
        page.backButton.getAttribute("aria-label") === "Back" &&
        !!byClass(page.backButton, "bk-label") &&
        allText(page.backButton) === "Back");
    page.backButton.click();
    check("A5 back tap still works", backs === 1);
    page.setBalances({ usdt: "12.40 USDT" });
    // RE-BASELINED Step437 (2026-12-27): Step425A pill reads
    // "Demo 12.40 USDT" until BOTH rails open (money OFF);
    // caller figure still shown verbatim after the label.
    check("A6 balance pill shows caller figure, demo-labelled",
        page.usdtText.textContent === "Demo 12.40 USDT");

    const bare = protoPage(makeDocument(), {
        title: "Terms and privacy", topBar: false,
        onBack: () => {}
    });
    check("A7 topBar:false pages get no top bar/bell",
        !byClass(bare.root, "ptop") && !bare.bellButton);
    const noBell = protoPage(makeDocument(), {
        title: "X", onBack: () => {}
    });
    check("A8 no notifications handler, no dead bell",
        !noBell.bellButton);
}

// B. Chrome geometry pins (claude-139 chrome.json).
{
    const proto = read("../protoPage.js");
    check("B1 portrait topbar 71px, back/title 46/28px",
        proto.includes("min-height: 71px") &&
        proto.includes(".px .bk { width: 46px; height: 46px") &&
        proto.includes(".px .ptitle > .h { font-size: 28px"));
    check("B2 landscape topbar 54px, back 38px, title 24px",
        proto.includes("min-height: 54px") &&
        proto.includes("width: 38px; height: 38px"));
    check("B3 portrait wallet pill not hidden by theme",
        proto.includes(".px.P .pt .wm { display: flex; }"));
    check("B4 wide shell padding, no 1100px column",
        proto.includes("clamp(16px, 3vw, 48px)") &&
        !proto.includes("(100% - 1100px)"));
    const arena = read("../arenaTheme.js");
    check("B5 arena shell + clubs body caps killed",
        arena.includes(".p3d-shell { width: 100%") &&
        !arena.includes(".p3d-clubs__body { max-width: 1100px"));
    check("B6 Ranks card full width, friends 1400 cap",
        arena.includes(
            ".p3d-board .p3d-board__card { width: 100%; }") &&
        arena.includes("width: min(1400px, 100%)"));
    check("B7 hand-built icon back in shared sheet",
        arena.includes(".px .pt .bk { clip-path: none; width: 46px") &&
        arena.includes(".px .bk-label"));
}

// C. Wide per-view pins.
{
    const ranks = read("../LeaderboardView.js");
    check("C1 Ranks grid rail only >=1000px, card uncapped",
        ranks.includes("max-width:none") &&
        ranks.includes(
            "grid-template-columns:minmax(300px,380px)"));
    const shop = read("../ShopView.js");
    check("C2 Shop uncapped, tiles stretch >=140px",
        shop.includes(".px.b328-shop .pbd { width:100%; " +
            "max-width:none") &&
        shop.includes("minmax(140px, 1fr)") &&
        !shop.includes("repeat(auto-fill, 92px)"));
    const wallet = read("../WalletPanel.js");
    check("C3 Wallet cap raised to shell",
        wallet.includes(".px .p3d-wallet { width:100%; " +
            "max-width:none"));
    const clubs = read("../ClubsView.js");
    check("C4 Clubs tabs min-content, body full width",
        clubs.includes("min-width:max-content") &&
        clubs.includes(".p3d-clubs__body{width:100%"));
    const home = read("../HomeView.js");
    check("C5 Home wide --u height-capped (no tab overlap)",
        home.includes("--u:min(1.185vw,1.76dvh)"));
    const swipe = read("../venueSwipe.js");
    check("C6 carousel gutter + 1600 dialog, arrows in gutter",
        swipe.includes("width:min(1600px,calc(100% - 48px))") &&
        swipe.includes("padding:0 64px"));
    const profile = read("../ProfileView.js");
    check("C7 Profile wide rail grid, 1280 cap gone",
        profile.includes(
            "grid-template-columns:minmax(380px,460px)") &&
        !profile.includes("width:min(1280px,100%)"));
    const venues = read("../ProtoVenuesLazy.js");
    check("C8 Venues full shell, cards >=320px",
        venues.includes("minmax(320px,1fr)") &&
        !venues.includes("width:min(1240px,100%)"));
}

// D. Bell wiring at callers + deliberate deltas intact.
{
    for (const f of ["LeaderboardView", "ProfileView",
        "ShopView", "SeasonsView", "WalletPanel",
        "ProtoVenuesLazy"]) {
        check(`D bell wired in ${f}`,
            read(`../${f}.js`)
                .includes('onNavigate("notifications")'));
    }
    const main = read("../../main3d.js");
    check("D7 trust bell routes to notifications view",
        main.includes("trustNotifications") &&
        main.includes('lobbyView.onNavigate("notifications")'));
    const terms = read("../RemainingScreens.js");
    check("D8 Terms topBar:false (chrome.json)",
        terms.includes("topBar: false"));
    const trust = read("../TrustViews.js");
    check("D9 Install topBar:false (chrome.json)",
        trust.includes("topBar: false"));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
