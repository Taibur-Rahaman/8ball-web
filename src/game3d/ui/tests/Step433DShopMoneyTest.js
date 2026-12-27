// Step433D cycle7 batch D shop/money pin.
// Shop Cues (tap preview top card) Skins (tap preview)
// Avatars Badges Wallet Deposit Withdraw Limits Affiliate
// Spin/boxes. Money OFF hard: deposits/payouts SOON,
// allowlists empty, bonus separate non-withdrawable, no
// fake prices, BUY SOON honest. Font italic headings,
// straight tabular numbers, no 900.
// Run: node src/game3d/ui/tests/Step433DShopMoneyTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const shop = read("../ShopView.js");
const cue = read("../CueShop.js");
const wallet = read("../WalletPanel.js");
const affiliate = read("../AffiliateView.js");
const rewards = read("../RewardsView.js");
const spin = read("../MissingPages223Lazy.js");
const typo = read("../arenaTypography.js");
const deposit = read("../DepositView.js");
const withdraw = read("../WithdrawView.js");
const limits = read("../LimitsView.js");
const depositsCfg = read("../../../../server/config/deposits.js");
const payoutCfg = read("../../../../server/payments/PayoutProviderContract.js");

console.log("\nSTEP433D\n");
// Money OFF allowlists empty
check("1 deposit allowlist empty",
    depositsCfg.includes("SUPPORTED_DEPOSIT_NETWORKS = Object.freeze([])"));
check("2 payout allowlist empty",
    payoutCfg.includes("SUPPORTED_PAYOUT_NETWORKS = Object.freeze([])"));
// Spin/boxes honest SOON, no invented odds/prize
check("3 spin model not live, SOON labels",
    spin.includes("live: false") &&
    spin.includes('spinLabel: "SPIN · SOON"') &&
    spin.includes("oddsPrinted: false"));
check("4 spin/hourly/winbox buttons disabled",
    (spin.match(/Btn\.disabled = true/g) || []).length >= 3);
check("5 rewards spin+hourly SOON disabled",
    rewards.includes('"Daily spin"') &&
    rewards.includes("btn.disabled = true"));
// Step433D fix: spin balance 2dp like topbar (was 12.4)
check("6 spin balance fixed2",
    spin.includes("formatUsdt(this.balanceUnits,\n                        { fixed2: true })"));
// Affiliate honest: rewards not live, masked names
check("7 affiliate rewards-not-live copy",
    /not live yet/i.test(affiliate));
// Wallet bonus separate non-withdrawable
check("8 bonus cannot withdraw copy",
    /cannot withdraw/i.test(wallet) &&
    /can never be/i.test(wallet));
// BUY SOON honest, no fake avatar price
check("9 buy-soon + price-not-set",
    /BUY · SOON|BUY.SOON/.test(cue + shop) &&
    /Not set yet|not set yet/.test(cue + shop + wallet));
// Font: numbers straight tabular, no 900 in scope
check("10 tabular straight numbers rule",
    typo.includes("tabular-nums") &&
    typo.includes('font-style:normal!important'));
const scope = shop + cue + wallet + affiliate + rewards + spin;
check("11 no font-weight 900 in scope",
    !/font-weight:\s*900|fontWeight:\s*900|800 900/.test(scope));
// Cue/skin tap preview wiring present
check("12 cue preview + skin preview",
    /PREVIEW/.test(cue + shop) && /preview/i.test(shop));

check("13 deposit design-only, no coin/network promised",
    deposit.includes("Design only. Real deposits are off") &&
    deposit.includes("Deposits are off. No coin, network or"));
check("14 withdraw design-only + confirm SOON",
    withdraw.includes("Design only. Real payouts are off") &&
    withdraw.includes("cannot be confirmed"));
check("15 limits view present, no 900 in money views",
    limits.length > 500 &&
    !/font-weight:\s*900|fontWeight:\s*900/.test(deposit + withdraw + limits));

console.log(`\nSTEP433D ${passed}/${passed + failed}\n`);
process.exit(failed ? 1 : 0);
