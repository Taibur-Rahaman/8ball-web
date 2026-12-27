// Step435D cycle9 batch D shop/money pin.
// Wallet cash/bonus Deposit Withdraw Limits Cues (tap
// top preview) Skins (tap preview) Badges Avatars
// Affiliate Spin Rewards Knockouts 4/8/16 + detail/join.
// Money OFF hard: allowlists empty, bonus
// non-withdrawable, no fake prices/counters/odds.
// Step435D fix: bracket detail paid JOIN reads
// JOIN KNOCKOUT SOON disabled while deposits off
// (was bright enabled; lobby/dialog already gated).
// Run: node src/game3d/ui/tests/Step435DShopMoneyTest.js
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
const lobby = read("../TournamentLobbyView.js");
const detail = read("../TournamentDetailView.js");
const join = read("../TournamentJoinDialog.js");
const main = read("../../main3d.js");
const depositsCfg = read("../../../../server/config/deposits.js");
const payoutCfg = read("../../../../server/payments/PayoutProviderContract.js");

console.log("\nSTEP435D\n");
check("1 deposit allowlist empty",
    depositsCfg.includes("SUPPORTED_DEPOSIT_NETWORKS = Object.freeze([])"));
check("2 payout allowlist empty",
    payoutCfg.includes("SUPPORTED_PAYOUT_NETWORKS = Object.freeze([])"));
check("3 spin SOON, no odds printed",
    spin.includes("live: false") &&
    spin.includes('spinLabel: "SPIN · SOON"') &&
    spin.includes("oddsPrinted: false"));
check("4 spin/hourly/winbox disabled",
    (spin.match(/Btn\.disabled = true/g) || []).length >= 3);
check("5 rewards spin+hourly SOON disabled",
    rewards.includes('"Daily spin"') && rewards.includes("btn.disabled = true"));
check("6 affiliate rewards-not-live",
    /not live yet/i.test(affiliate));
check("7 bonus cannot withdraw",
    /cannot withdraw/i.test(wallet) && /can never be/i.test(wallet));
check("8 buy-soon + price-not-set",
    /BUY · SOON|BUY.SOON/.test(cue + shop) &&
    /Not set yet|not set yet/.test(cue + shop + wallet));
check("9 tabular straight numbers",
    typo.includes("tabular-nums") &&
    typo.includes('font-style:normal!important'));
const scope = shop + cue + wallet + affiliate + rewards +
    spin + lobby + detail + join;
check("10 no font-weight 900 in scope",
    !/font-weight:\s*900|fontWeight:\s*900/.test(scope));
check("11 cue + skin tap preview wiring",
    /PREVIEW/.test(cue + shop) && /preview/i.test(shop));
check("12 deposit design-only",
    deposit.includes("Design only. Real deposits are off"));
check("13 withdraw design-only + cannot confirm",
    withdraw.includes("Design only. Real payouts are off") &&
    withdraw.includes("cannot be confirmed"));
check("14 limits present, no 900 money views",
    limits.length > 500 &&
    !/font-weight:\s*900/.test(deposit + withdraw + limits));
check("15 knockout sizes 4/8/16 + lobby JOIN SOON",
    lobby.includes("const sizes = [4, 8, 16]") &&
    lobby.includes("joinSoon") &&
    /JOIN · \$\{formatUsdt\(/.test(lobby) &&
    lobby.includes('" · SOON"'));
check("16 join winner = winnerGetsUnits first",
    join.includes("t.winnerGetsUnits") &&
    join.indexOf("t.winnerGetsUnits") <
        join.indexOf("t.prizePoolUnits"));
check("17 join confirm SOON disabled money-off",
    join.includes("get entrySoon()") &&
    join.includes('"JOIN · SOON"') &&
    join.includes("this.submitting || this.entrySoon"));
// Step435D fix: detail JOIN gated like lobby/dialog
check("18 detail entrySoon gate (paid + deposits off)",
    detail.includes("get entrySoon()") &&
    detail.includes("this.tournament.entryFeeUnits") &&
    detail.includes("this.moneyRails.depositsEnabled === true"));
check("19 detail JOIN SOON label + disabled + click guard",
    detail.includes('"JOIN KNOCKOUT \\u00b7 SOON"') &&
    detail.includes("join.disabled = this.entrySoon") &&
    detail.includes("if (this.entrySoon) return;"));
check("20 detail no-entry copy + muted soon class",
    detail.includes("no entry can be taken") &&
    detail.includes("p3d-tdet__join--soon"));
check("21 detail setMoneyRails repaints join",
    /setMoneyRails\(rails\)[\s\S]{0,600}this\._render\(\)/.test(detail));
check("22 main3d feeds rails to detail + join dialog",
    main.includes("tournamentDetailView") &&
    main.includes(".setMoneyRails?.(result)") &&
    main.includes("tournamentJoinDialog.setMoneyRails"));
check("23 shop/rewards buys disabled while rails off",
    shop.includes("buy.disabled = this.busy || !railsOpen") &&
    rewards.includes("!design.owned && !this.purchasesEnabled"));

console.log(`\nSTEP435D ${passed}/${passed + failed}\n`);
process.exit(failed ? 1 : 0);
