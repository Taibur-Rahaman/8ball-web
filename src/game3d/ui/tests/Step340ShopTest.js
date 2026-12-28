// Step340 batch5 part A contract: Shop Cues/Avatars +
// Wallet/Deposit/Withdraw/Limits SOON same-to-same vs
// claude-139 (chrome.json task pages: top bar + back row,
// NO tab bar, main button pinned 14px above bottom).
// Money OFF honest SOON, no fake prices/coins/rail/QR,
// demo labelled, reduced motion on every touched screen.
import fs from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) =>
    fs.readFileSync(new URL(rel, import.meta.url), "utf8");
const wallet = read("../WalletPanel.js");
const deposit = read("../DepositView.js");
const withdraw = read("../WithdrawView.js");
const limits = read("../LimitsView.js");
const shop = read("../ShopView.js");
const cues = read("../CueShop.js");
const main = read("../../main3d.js");

check("wallet SOON actions, no live deposit/withdraw label",
    wallet.includes('"Deposit soon"') &&
    wallet.includes('"Withdraw soon"') &&
    wallet.includes("min-height:48px"));
check("wallet available/held one row, activity 51px rows",
    wallet.includes("p3d-wallet__balance-card .kv") &&
    wallet.includes("min-height:51px"));
check("page title follows task page, duplicate heading hidden",
    wallet.includes('_setPageTitle("Deposit")') &&
    wallet.includes('_setPageTitle("Withdraw")') &&
    wallet.includes('_setPageTitle("Limits")') &&
    wallet.includes("p3d-wallet--sub"));
check("deposit CONTINUE pinned 14px, SOON + disabled",
    deposit.includes("deposit-continue-soon") &&
    deposit.includes("Continue \\u00b7 SOON") &&
    deposit.includes("bottom:calc(14px") &&
    deposit.includes("position:sticky"));
check("deposit names no rail/network, demo labelled, no QR",
    deposit.includes("DESIGN_NETWORKS = Object.freeze([])") &&
    deposit.includes("DEMO - DO NOT SEND") &&
    deposit.includes("Coins and networks are not decided yet"));
check("deposit chips equal row of four 44px",
    deposit.includes("repeat(4,minmax(0,1fr))") &&
    deposit.includes(".p3d-deposit__chip { min-height:44px"));
check("withdraw REVIEW pinned 14px, SOON + disabled",
    withdraw.includes("withdraw-review-soon") &&
    withdraw.includes("Review withdrawal \\u00b7 SOON") &&
    withdraw.includes("bottom:calc(14px") &&
    withdraw.includes("Coin and network are not open yet"));
check("withdraw fee never invented",
    withdraw.includes('"Shown before you confirm"'));
check("limits period buttons 44px, SOON cards disabled",
    limits.includes(".p3d-limits__period { min-height:44px") &&
    limits.includes('data-soon'));
check("shop titles Cues/Avatars, BUY SOON no price",
    shop.includes('index === 3 ? "Avatars"') &&
    shop.includes('"BUY · SOON"') &&
    shop.includes("Prices are not set yet") &&
    shop.includes("repeat(4, minmax(0,1fr))"));
check("shop deposit banner honest SOON",
    shop.includes('"DEPOSIT SOON"') &&
    shop.includes("USDT deposits are not open yet"));
check("cues 55px rows (61 pitch), 44px price/USE button, server prices",
    cues.includes(".p3d-cues .p3d-cue { min-height:55px;") &&
    cues.includes("min-width:62.5px; width:62.5px;") &&
    cues.includes("formatUsdt(skin.priceUnits)"));
check("no fake counters/coins copy added",
    !/players online|coins soon.*buy now/i.test(
        wallet + shop + cues));
check("reduced motion on every touched screen",
    [wallet, deposit, withdraw, limits, shop, cues]
        .every((s) => s.includes("prefers-reduced-motion")));
// Chrome (parent landed in main3d): design task pages
// have NO tab bar - WALLET/BUY_AVATAR map to null; SHOP dock (Step459B).
check("no tab bar wallet/avatar-buy; Shop keeps dock (Step459B)",
    main.includes("[VIEW.WALLET]: null") &&
    main.includes('[VIEW.SHOP]: "shop"') /* Step459B dock stays on Shop */ &&
    main.includes("[VIEW.BUY_AVATAR]: null"));
console.log(`Step340Shop: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
