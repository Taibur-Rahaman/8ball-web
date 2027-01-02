// Step385D Shop/Trust pins: money OFF = BUY·SOON disabled
// everywhere, wallet sub-views keep a working back row,
// unknown balance never reads "— USDT".
// Run: node src/game3d/ui/tests/Step385DShopTrustTest.js
import fs from "node:fs";
let passed = 0, failed = 0;
const check = (label, ok) => {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else { failed += 1; console.log("  FAIL", label); }
};
const read = (name) =>
    fs.readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
const wallet = read("WalletPanel.js");
const cues = read("CueShop.js");
const shop = read("ShopView.js");
const profile = read("ProfileView.js");
const rewards = read("RewardsView.js");
const withdraw = read("WithdrawView.js");
const limits = read("LimitsView.js");
const proto = read("protoPage.js");
const trust = read("trustShared.js");
const remaining = read("RemainingScreens.js");
const seasons = read("SeasonsView.js");
const settings = read("SettingsView.js");

console.log("\nSTEP385D SHOP/TRUST\n");
check("wallet header back never hidden in sub-view",
    wallet.includes("_closeSubView()") &&
    !wallet.includes('open ? "none" : ""'));
check("cue buy gated, BUY SOON preview sheet confirm disabled while OFF (Step421D1)",
    cues.includes("setPurchasesEnabled") &&
    cues.includes("soonBuy") &&
    cues.includes("previewSkin") &&
    cues.includes("buy.disabled = this.busy || previewOnly"));
check("shop/profile start gated, rails propagate",
    shop.includes("purchasesEnabled: false") &&
    profile.includes("purchasesEnabled: false") &&
    shop.includes("cueShop.setPurchasesEnabled(open)") &&
    profile.includes("setMoneyRails(rails)"));
check("avatar BUY SOON opens AvatarBuy sheet, confirm disabled there (Step421D1)",
    shop.includes("onBuyAvatar(firstLocked)") &&
    shop.includes("Preview buying an avatar"));
check("rewards board BUY SOON disabled while OFF",
    rewards.includes("setPurchasesEnabled") &&
    rewards.includes("!this.purchasesEnabled"));
check("withdraw/limits SOON primaries disabled",
    withdraw.includes("submit.disabled = true") &&
    // Step410: self-exclusion break is wired only when the
    // handler exists; disabled until wired/sending/sent.
    limits.includes("breakStart.disabled = !breakWired ||"));
check("unknown balance is USDT SOON, never em-dash USDT (Step396)",
    proto.includes("USDT \\u00b7 SOON") &&
    !proto.includes('"\\u2014 USDT"') &&
    profile.includes('this._balanceText() || "USDT soon"'));
check("help L/W faq/links no overlap rule",
    trust.includes("p3d-trust-help>.pbd>.lst{grid-column:auto}"));
check("support/terms wide single column",
    remaining.includes("p3d345-support") &&
    remaining.includes("p3d345-terms") &&
    remaining.includes("width:min(720px,100%)"));
check("seasons tier grid forced, no overflow",
    seasons.includes("repeat(2,minmax(0,1fr))!important") &&
    seasons.includes("repeat(4,minmax(0,1fr))!important"));
check("settings bell is outline SVG, not emoji",
    !settings.includes("🔔") &&
    settings.includes('viewBox="0 0 24 24"'));
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
