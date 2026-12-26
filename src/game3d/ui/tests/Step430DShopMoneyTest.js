// Step430D cycle4 batch D shop/money pin.
// Shop/Cues tap-preview top card, Skins tap preview +
// board USE/IN USE, Avatars/Badges/Frames, Wallet
// cash/bonus, Deposit/Withdraw/Limits SOON. Money OFF:
// allowlists empty, no fake prices. Font: italic headings,
// straight prices/numbers/names, title 28P/24L, no 900
// (incl. inline fontWeight, which Step428's scan missed).
// Run: node src/game3d/ui/tests/Step430DShopMoneyTest.js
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
const seasons = read("../SeasonsView.js");
const typo = read("../arenaTypography.js");
const depositsCfg = read("../../../../server/config/deposits.js");
const payoutCfg = read("../../../../server/payments/PayoutProviderContract.js");

console.log("\nSTEP430D\n");
// Money OFF allowlists empty
check("1 deposit allowlist empty",
    depositsCfg.includes("SUPPORTED_DEPOSIT_NETWORKS = Object.freeze([])"));
check("2 payout allowlist empty",
    payoutCfg.includes("SUPPORTED_PAYOUT_NETWORKS = Object.freeze([])"));
// No 900 anywhere in scope, inline included
for (const [label, src] of [["shop", shop], ["cue", cue],
        ["wallet", wallet], ["seasons", seasons]]) {
    check(`3 no 900 weight (${label})`,
        !/fontWeight\s*=\s*"900"|font-weight:\s*900|800 900|\b900\s+\d+px/.test(src));
}
// Skin tile keyboard preview (role=button)
check("4 skin tile Enter/Space previews",
    shop.includes("Step430D: role=button tile") &&
    shop.includes('event.key === "Enter"'));
// Board USE / IN USE wired to equip API, SOON buys disabled
check("5 board USE/IN USE + equipBoard",
    shop.includes('inUse ? "IN USE" : "USE"') &&
    shop.includes("equipBoard(design.id)") &&
    shop.includes("buy.disabled = this.busy || !railsOpen"));
// Cue tap preview into top card + price·SOON while OFF
check("6 cue preview top card + SOON pill",
    /PREVIEW/.test(cue) && cue.includes("SOON"));
// Wallet cash/bonus separate, bonus non-withdrawable
check("7 wallet cash/bonus separate",
    wallet.includes("Cash \\u00b7 withdrawable") &&
    wallet.includes("Bonus \\u00b7 cannot withdraw") &&
    wallet.includes("can never be"));
// Straight names/numbers over .h italic
check("8 typography straight names/amounts",
    typo.includes('Step430D: card names') &&
    typo.includes('.h[class*="__name"]') &&
    typo.includes(".h.p3d-wallet__total"));
check("9 shop/wallet name+amount classes",
    shop.includes("h p3d-shop__name") &&
    wallet.includes("h p3d-wallet__amount"));
// Title tokens 28P/24L italic, no 900 token
check("10 title italic 28P/24L",
    typo.includes('title: "italic 800 28px') &&
    typo.includes('titleLandscape: "italic 800 24px'));
console.log(`\nSTEP430D ${passed}/${passed + failed}\n`);
process.exit(failed ? 1 : 0);
