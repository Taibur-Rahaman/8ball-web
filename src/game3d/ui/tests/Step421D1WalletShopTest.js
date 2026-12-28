// Step421D1 pin: Batch D wallet/shop/rewards P1+P2.
// Money OFF: bonus separate/non-withdrawable, no fake
// prices/networks, every SOON confirm disabled.
import fs from "node:fs";
import { toHistoryModel } from "../../../wallet/WalletModel.js";

let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) =>
    fs.readFileSync(new URL(rel, import.meta.url), "utf8");
const withdraw = read("../WithdrawView.js");
const cues = read("../CueShop.js");
const shop = read("../ShopView.js");
const deposit = read("../DepositView.js");
const wallet = read("../WalletPanel.js");
const limits = read("../LimitsView.js");
const rewards = read("../RewardsView.js");
const avatarBuy = read("../MissingScreensLazy.js");
const shared = read("../missingScreensShared.js");
const main = read("../../main3d.js");

// Dock hidden where design lacks it (task pages).
check("dock hidden on Wallet/Shop/BuyAvatar",
    main.includes("[VIEW.WALLET]: null") &&
    main.includes('[VIEW.SHOP]: "shop"') /* Step459B dock stays on Shop */ &&
    main.includes("[VIEW.BUY_AVATAR]: null"));

// WithdrawConfirm sheet (Withdraw page itself untouched
// by this lane): scoped button rules beat .px reset,
// big lime confirm + outlined back, SOON disabled,
// two-column landscape.
check("withdraw-confirm scoped lime/outlined buttons",
    withdraw.includes(
        ".p3d-withdraw__sheet .p3d-sheet__confirm{") &&
    withdraw.includes("min-height:56px") &&
    withdraw.includes(
        ".p3d-withdraw__sheet .p3d-sheet__back{") &&
    withdraw.includes("confirm.disabled = true") &&
    withdraw.includes("Confirm withdrawal \\u00b7 SOON"));
check("withdraw-confirm two-column landscape, no fake network",
    withdraw.includes("p3d-sheet__main") &&
    withdraw.includes("grid-template-columns:minmax(0,1.15fr)") &&
    withdraw.includes('"Network", "Not open yet"') &&
    !withdraw.includes("Tron (TRC20)\""));

// CueBuy reachable preview, confirm disabled SOON.
check("cuebuy preview door from pill/row/edition",
    cues.includes("this.previewSkin = skin") &&
    cues.includes("p3d-cue--preview") &&
    cues.includes("Preview buying Doomsday") &&
    cues.includes('"BUY THIS CUE?"'));
check("cuebuy confirm disabled SOON, no invented price",
    cues.includes('previewOnly ? "BUY · SOON"') &&
    cues.includes("buy.disabled = this.busy || previewOnly") &&
    cues.includes('"Price not set yet"') &&
    !cues.includes('"5 USDT"') &&
    cues.includes('"After buying"'));

// AvatarBuy chrome + sheet + after-buying row.
check("avatarbuy chrome/sheet/after-buying",
    avatarBuy.includes("this._topbar(") &&
    avatarBuy.includes("ms-avatarbuy-sheet") &&
    avatarBuy.includes('"After buying"') &&
    avatarBuy.includes('"Shown when buying opens"') &&
    shared.includes(".ms-avatarbuy-sheet{flex:1"));
check("avatars BUY SOON opens sheet, L compact grid",
    shop.includes("onBuyAvatar(firstLocked)") &&
    shop.includes("b353-soon-strip") &&
    shop.includes("height:118px"));

// Deposit/DepositPay.
check("deposit CONTINUE in flow, quiet preview link",
    deposit.includes("p3d-deposit__foot") &&
    deposit.includes(".px .p3d-deposit__pinned{position:static") &&
    deposit.includes("Preview: send and track") &&
    deposit.includes('"Continue \\u00b7 SOON"'));
check("deposit amount box design size, compact banner",
    deposit.includes(".px .p3d-deposit__amount{min-height:72px}") &&
    deposit.includes("font-size:34px") &&
    deposit.includes(".px .p3d-deposit__soon{padding:8px 12px;"));

// Wallet labels/fold: model behaviour, not just strings.
const hist = toHistoryModel([
    { id: "1", type: "MATCH_WIN", amount: 1800000,
        description: "Match won", created_at: "2026-12-26" },
    { id: "2", type: "CHALLENGE_REFUND", amount: 2000000,
        description: "x", created_at: "2026-12-26" },
    { id: "3", type: "SHOP_PURCHASE", amount: -1000000,
        description: "Cue: Midnight", created_at: "2026-12-25" }
]);
check("wallet activity labels + 2-decimal amounts",
    hist.ok && hist.rows.length === 3 &&
    hist.rows[0].label === "Match won" &&
    hist.rows[0].amountText.includes("1.80") &&
    hist.rows[1].label === "Challenge entry returned" &&
    hist.rows[2].label === "Cue: Midnight" &&
    hist.rows[2].amountText.includes("1.00"));
check("wallet compact stats, no filter tabs, bonus words",
    wallet.includes("p3d-wallet__stats") &&
    wallet.includes("no filter tabs") &&
    wallet.includes("Bonus \\u00b7 cannot withdraw") &&
    wallet.includes("it can never be "));

// Limits SAVE lime + grouping.
check("limits SAVE lime scoped, period outlines",
    limits.includes(".px .p3d-limits .p3d-limits__primary{") &&
    limits.includes(
        ".px .p3d-limits .p3d-limits__period{border:1px solid") &&
    limits.includes("leftCol.appendChild(card)") &&
    limits.includes("leftCol.appendChild(check)") &&
    limits.includes("rightCol.appendChild(breakCard)"));

// Rewards chrome/CLAIM/L columns.
check("rewards header chrome/back/balance + lime CLAIM",
    rewards.includes("p3d-rewards__head") &&
    rewards.includes("p3d-rewards__back") &&
    rewards.includes("p3d-rewards__bal") &&
    rewards.includes("p3d-rewards__claim") &&
    rewards.includes("p3d-rewards__cols") &&
    rewards.includes("grid-template-columns:minmax(0,1fr) minmax(0,1fr)"));

console.log(`\nStep421D1: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
