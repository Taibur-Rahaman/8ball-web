// Step426D cycle3 batch D shop/money/rank/knockout pin.
// Wallet/Deposit/Withdraw/Limits/Cues/Skins/Badges/Avatars/
// Shop/Ranks/Knockouts/Seasons/Rewards rechecked P+L vs
// Claude Final. Money OFF: BUY/JOIN SOON muted, no fake
// prices (server catalogue only), bonus non-withdrawable.
// Run: node src/game3d/ui/tests/Step426DShopMoneyTest.js
import { readFileSync } from "node:fs";
import TournamentLobbyView from "../TournamentLobbyView.js";
import { makeDocument, allText }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const wallet = read("../WalletPanel.js");
const deposit = read("../DepositView.js");
const withdraw = read("../WithdrawView.js");
const limits = read("../LimitsView.js");
const shop = read("../ShopView.js");
const cue = read("../CueShop.js");
const rewards = read("../RewardsView.js");
const seasons = read("../SeasonsView.js");
const ranks = read("../LeaderboardView.js");
const ko = read("../TournamentLobbyView.js");
const ms = read("../missingScreensShared.js");

console.log("\nSTEP426D\n");

// 1 Wallet limits row stacked + pause icon + 44 chevron
check("1 wallet limitrow grid stacked, chevron 44 centred",
    wallet.includes("grid-template-columns:44px minmax(0,1fr) 44px") &&
    wallet.includes(".p3d-wallet__limitrow::before") &&
    wallet.includes("cannot withdraw"));

// 2 Deposit amount white, unit gold, chip outline not filled
check("2 deposit amount white/gold unit/outline chip",
    deposit.includes("-webkit-text-fill-color:#EEF1E8") &&
    deposit.includes(".p3d-deposit__unit{color:#F7D250") &&
    deposit.includes('background:rgba(198,255,90,.10);border:1.5px solid #C6FF5A'));

// 3 Withdraw gold unit, outline selected chip, L compact
check("3 withdraw gold unit + outline chip + L compact",
    withdraw.includes(".p3d-withdraw__unit{color:#F7D250") &&
    withdraw.includes(".p3d-withdraw__chip--on{background:rgba(198,255,90,.10)") &&
    withdraw.includes("Shown before you confirm"));

// 4 Limits design label colours + gold unit
check("4 limits time blue / break red / gold unit",
    limits.includes("p3d-limits__label--time") &&
    limits.includes("p3d-limits__label--break") &&
    limits.includes(".p3d-limits__unit{color:#F7D250"));

// 5 Shop: cloth swatch per board, BUY-SOON muted, no fake price
check("5 shop cloth swatch + muted doom buy + price not set",
    shop.includes("p3d-shop__cloth") &&
    shop.includes(".b353-doom-buy{opacity:.68") &&
    shop.includes("Prices are not set yet") &&
    shop.includes("DEPOSIT SOON"));

// 6 Cue price pill muted SOON, price only from catalogue
check("6 cue soon pill muted gold, no invented 5 USDT",
    cue.includes(".p3d-cue__action--soon.p3d-btn{background:linear-gradient(180deg,#ffe27a") &&
    cue.includes("opacity:.68") &&
    cue.includes("Price not set yet") && !cue.includes("5 USDT"));

// 7 Rewards SOON right-aligned, CLAIM grid, chips nowrap
check("7 rewards soon-btn margin-left auto + daily grid",
    rewards.includes(".p3d-rewards__soon-btn{margin-left:auto}") &&
    rewards.includes("grid-template-columns:minmax(0,1fr) auto"));

// 8 Seasons tier bar attached, L compact
check("8 seasons tier bar attached to card",
    seasons.includes(".tier{gap:0}") &&
    seasons.includes("border-radius:0 0 16px 16px"));

// 9 Ranks week title upright, portrait row pitch
check("9 ranks league title upright",
    ranks.includes(".p3d-board__league .h{font-style:normal}"));

// 10 Knockouts back chevron single, seated bar real track
check("10 ko back chevron unclipped, seated 7px track",
    ko.includes(".pt .bk{padding:0;place-items:center;clip-path:none}") &&
    ko.includes(".b328-ko__seated{height:7px") &&
    ko.includes(".b328-ko__seated>i{background:#C6FF5A"));

// 11 AvatarBuy bottom sheet hugs content (portrait)
check("11 avatarbuy sheet flex none margin-top auto",
    ms.includes(".ms-avatarbuy-sheet{flex:none;margin-top:auto}"));

// 12 Knockout JOIN SOON behaviour both ways (money OFF)
const rows = [{ id: "t1", name: "London", status: "REGISTRATION",
    entryFeeUnits: 1000000, maxPlayers: 4, registeredPlayers: 3,
    prizePoolUnits: 3000000, winnerGetsUnits: 3600000,
    registrationClosesAt: null }];
async function koText(rails) {
    const v = new TournamentLobbyView({
        document: makeDocument(), onBack: () => {},
        onOpen: () => {}, onConfirmJoin: () => {},
        wallet: { usdt: "USDT" },
        tournamentClient: { list: async () =>
            ({ ok: true, tournaments: rows }) } });
    v.setMoneyRails(rails);
    await v.refresh();
    return allText(v.element);
}
{
    const off = await koText(
        { depositsEnabled: false, payoutsEnabled: false });
    check("12 paid JOIN reads SOON while deposits off",
        /JOIN · 1 USDT · SOON/.test(off), off.slice(0, 200));
    const on = await koText(
        { depositsEnabled: true, payoutsEnabled: true });
    check("12 JOIN plain when deposits on",
        /JOIN · 1 USDT/.test(on) && !/JOIN · 1 USDT · SOON/.test(on));
}

// 13/18 Cue tap -> top PREVIEW card; skin tap -> preview
check("18 cue tap previews in top card (topPreviewId)",
    cue.includes("this.topPreviewId = null") &&
    cue.includes("_previewTop(skin)") &&
    cue.includes("p3d-cue--previewing") &&
    cue.includes("Preview ${skin.name} in the top card"));
check("13 skin tap previews at top of Skins pane",
    shop.includes("_skinPreviewId") &&
    shop.includes("p3d-shop__skin-preview") &&
    shop.includes("p3d-shop__tile--previewing"));

// 15 Knockout 4/8/16 tabs exact design geometry
check("15 ko tabs tray/pill exact geometry",
    ko.includes(".b328-ko__tab{flex:1 1 0;min-width:0;height:42px") &&
    ko.includes("border-radius:14px;padding:5px") &&
    ko.includes(".b328-ko__tab.on{background:#C6FF5A;color:#0B0F05}"));

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
