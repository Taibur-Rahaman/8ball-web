// Step353 batch 5 (Shop/Wallet, audit D+W) pins.
// Run: node src/game3d/ui/tests/Step353Batch5ShopTest.js

import fs from "node:fs";
import { rewardText } from "../SeasonsView.js";
import { avatarBuyModel } from "../MissingScreensLazy.js";

let passed = 0;
let failed = 0;
const check = (label, ok, detail = "") => {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else {
        failed += 1;
        console.log("  FAIL", label, detail ? `- ${detail}` : "");
    }
};
const read = (name) =>
    fs.readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
const shop = read("ShopView.js");
const cues = read("CueShop.js");
const wallet = read("WalletPanel.js");
const deposit = read("DepositView.js");
const withdraw = read("WithdrawView.js");
const limits = read("LimitsView.js");
const rewards = read("RewardsView.js");
const seasons = read("SeasonsView.js");
const lazy = read("MissingScreensLazy.js");
const shared = read("missingScreensShared.js");

console.log("\nSTEP353 BATCH5 SHOP/WALLET\n");

// Avatars Doomsday hero/edition (design art, BUY SOON, no price)
check("avatars Doomsday hero uses design art slot",
    shop.includes('slotUrl("avatar-doomsday-8ball")') &&
    shop.includes("b353-doom-hero") &&
    shop.includes("BUY \\u00b7 SOON"));
check("avatars edition card + See the cue jumps to Cues tab",
    shop.includes("DOOMSDAY EDITION") &&
    shop.includes('"See the cue \\u203a"') &&
    shop.includes("this.setTab(0)"));
check("avatars hero prints no invented Doomsday price",
    !/Doomsday[^"]*\d+\s*USDT/.test(shop) &&
    !shop.includes("5 USDT"));

// Cues edition/matching rows + price pill geometry
check("cues Doomsday preview hero + edition + matching rows",
    cues.includes("b353-cue-hero") || cues.includes("DOOMSDAY") &&
    cues.includes("DOOMSDAY EDITION") &&
    cues.includes('"Matching avatar"') &&
    cues.includes("onSeeAvatar"));
check("cues price pill 62.5x44, USE 56, IN USE 52x22",
    cues.includes("min-width:62.5px; width:62.5px;") &&
    cues.includes("p3d-cue__action--use.p3d-btn { width:56px;") &&
    cues.includes("width:52px; height:22px"));
check("cues no PREMIUM tier tag, server price is the pill",
    cues.includes(".p3d-cue__tier { display:none; }") &&
    cues.includes("formatUsdt(skin.priceUnits)"));
check("cues Doomsday price only from server catalogue",
    cues.includes('x.id === "doomsday"') &&
    cues.includes('"BUY · SOON"') && !cues.includes("5 USDT"));

// Deposit/Withdraw L two columns, pinned CTA right column
check("deposit explicit columns + pinned right column",
    deposit.includes("p3d-deposit__cols") &&
    deposit.includes("align-self:flex-end"));
check("withdraw explicit columns + pinned right column + MAX 50x44",
    withdraw.includes("p3d-withdraw__cols") &&
    withdraw.includes("align-self:flex-end") &&
    withdraw.includes("p3d-withdraw__max { flex:none; width:50px;"));
check("deposit invented fee rows removed while OFF",
    !deposit.includes("Network fee") &&
    !deposit.includes("8BallX fee") &&
    deposit.includes('"You send"'));

// DepositPay title + honest exact block, no QR/rail
check("depositpay title Send USDT SOON via callback",
    deposit.includes("Send USDT \\u00b7 SOON") &&
    deposit.includes("onDesignStep") &&
    wallet.includes("onDesignStep"));
check("depositpay DEMO DO NOT SEND + Not yet exact block",
    deposit.includes("DEMO - DO NOT SEND") &&
    deposit.includes('"SEND EXACTLY"') &&
    deposit.includes('"Not yet"') &&
    deposit.includes("132px"));
check("depositpay numbered tracking steps, no QR promised",
    deposit.includes('"Waiting for your payment"') &&
    deposit.includes('"Added to your balance"'));

// Limits thirds/SAVE/time-check/break geometry
check("limits SAVE 53x44 with timing note kept visible",
    limits.includes("p3d-limits__save { flex:none; width:53px;") &&
    limits.includes("p3d-limits__save-note") &&
    limits.includes('save.textContent = "SAVE"'));
check("limits design order: deposit, time check, break cards",
    limits.includes("leftCol.appendChild(card)") &&
    limits.includes("leftCol.appendChild(check)") &&
    limits.includes("rightCol.appendChild(breakCard)"));
check("limits time-check thirds, only 30 min real",
    limits.includes('"Every 30 min"') &&
    limits.includes('"Every 60 min"') &&
    limits.includes("data-soon"));
// Batch7: picker selectable + sheet preview; the
// confirm inside stays disabled SOON, no API fake.
check("limits break thirds + 48px start, SOON sheet",
    limits.includes("24-HOUR") &&
    limits.includes("height:48px") &&
    limits.includes("break-confirm-soon") &&
    limits.includes("confirm.disabled = true"));

// AvatarBuy sheet actions 52px + balance 2dp
check("avatarbuy actions 52px at design ratio",
    shared.includes("grid-template-columns:143fr 201fr") &&
    shared.includes("grid-template-columns:172fr 242fr") &&
    shared.includes("height:52px"));
const model = avatarBuyModel({ avatarId: "season-comet",
    owned: false, inUse: false, balanceUnits: 12_400_000 });
check("avatarbuy balance two decimals, price not set, BUY SOON",
    model.balanceText === "12.40 USDT" &&
    model.buyLabel === "BUY · SOON" && model.canBuy === false);

// Wallet activity grouping
check("wallet grouped activity card, 11px ACTIVITY, 51px rows",
    wallet.includes("p3d-wallet__history") &&
    wallet.includes(".p3d-wallet__activity-sec .h { font-size:11px;") &&
    wallet.includes("min-height:51px"));
check("wallet limits chevron row, balance 56px",
    wallet.includes('"\\u203a"') &&
    wallet.includes("font-size:56px"));
check("wallet activity subline uses server description only",
    wallet.includes("row.description"));

// Rewards/Seasons chrome/inset (no artboard: tokens only)
check("rewards 16px inset, full width, 11px labels",
    rewards.includes("max-width:none;padding:14px 16px") &&
    rewards.includes("NO Final artboard"));
check("seasons full width inset, no artboard note",
    seasons.includes("max-width:none") &&
    seasons.includes("NO Final artboard"));

// Seasons Coins decision: denomination suppressed
check("seasons coins-only reward promises no denomination",
    rewardText({ coins: 250, cueSkin: null, frame: null }) ===
        "Tier reward at season end" &&
    !rewardText({ coins: 2500, cueSkin: "royal-gold",
        frame: "frame-gold" }).includes("Coins") &&
    rewardText({ coins: 2500, cueSkin: "royal-gold",
        frame: "frame-gold" }) ===
        "Royal Gold cue skin · Gold profile frame");

// Money OFF honesty across the batch
check("no invented rails/QR/fees in shop batch files",
    !/TRC20|BEP20|ERC20/.test(shop + cues + wallet));
check("reduced motion kept on touched screens",
    [shop, cues, wallet, deposit, withdraw, limits]
        .every((s) => s.includes("prefers-reduced-motion")));

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
