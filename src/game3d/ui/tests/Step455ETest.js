// Step455E cycle23 batch E: shop/wallet/trust/settings/
// admin daily. Money-OFF leak hunt all verbs: shop
// banner no longer implies buying settles from balance;
// wallet headline/pill cash-only (bonus separate, never
// withdrawable), bonus/email copy conditional on payout
// rail; wallet sub-view open keeps focus off BODY;
// limits break/usage/session demo-off truth; account
// email line; admin fee example labelled demo; rewards
// board price SOON while purchases off. Legal brackets
// zero, Branding 77 slots. Money OFF, no push/deploy.
// Harness fixtures only, not Sir's phone, not live.
// Run: node src/game3d/ui/tests/Step455ETest.js
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { feeExample } from "../ProtoAdminView.js";
import { BRANDING_SLOTS } from "../../../../shared/branding/brandingSlots.js";

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../../../..");
let passed = 0, failed = 0;
function check(label, cond, detail = "") {
    if (cond) { passed += 1; console.log("  PASS", label); }
    else { failed += 1;
        console.log("  FAIL", label, detail ? "-> " + detail : ""); }
}
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const shop = read("src/game3d/ui/ShopView.js");
const wallet = read("src/game3d/ui/WalletPanel.js");
const limits = read("src/game3d/ui/LimitsView.js");
const remaining = read("src/game3d/ui/RemainingScreens.js");
const rewards = read("src/game3d/ui/RewardsView.js");

check("1 shop banner: buying off, prices preview only",
    !/paid from the balance you/.test(shop) &&
    /buying are not open yet/.test(shop) &&
    /prices are preview only/.test(shop));
check("2 wallet headline+pill cash-only, bonus separate",
    /"CASH BALANCE"/.test(wallet) &&
    (wallet.match(/twoDecimalUsdt\(balance\.availableUnits\)/g) || []).length >= 2 &&
    !/twoDecimalUsdt\(balance\.totalUnits\)/.test(wallet) &&
    wallet.includes("Bonus \\u00b7 cannot withdraw"));
check("3 wallet bonus/email copy follows payout rail",
    /Demo winnings stay demo in this beta/.test(wallet) &&
    /Withdrawals " \+\s*"are off in this beta/.test(wallet) &&
    /_railOpen\("payoutsEnabled"\)/.test(wallet));
check("4 wallet sub-view open restores focus to Back",
    /_focusSubViewBack\(\)/.test(wallet) &&
    (wallet.match(/this\._focusSubViewBack\(\);/g) || []).length === 3);
check("5 limits break sheet beta truth",
    !/withdrawals work/.test(limits) &&
    !/"Withdrawals", "Stay open"/.test(limits) &&
    /Withdrawals \(off in beta\)", "Stay off"/.test(limits) &&
    /Demo matches and knockouts/.test(limits));
check("6 limits usage/session demo while deposits off",
    /cap saved/.test(limits) &&
    /nothing can be deposited/.test(limits) &&
    /"Demo entries"/.test(limits) && /"Demo prizes"/.test(limits));
check("7 account email line honest beta",
    !/Withdrawals only go to an account/.test(remaining) &&
    /Withdrawals are off in this beta/.test(remaining));
check("8 admin fee example labelled demo",
    /demo/.test(feeExample(10)) && feeExample(10).includes("18 USDT"));
check("9 rewards board price SOON while purchases off",
    /purchasesEnabled \? "" : " \\u00b7 SOON"/.test(rewards));
check("10 legal zero brackets + branding 77",
    !/\[[A-Z][^\]]{2,}\]/.test(
        remaining.split("TERMS_SECTIONS")[1] || "") &&
    BRANDING_SLOTS.length === 77);
check("11 money verbs stay SOON/disabled in scope",
    /DEPOSIT SOON/.test(shop) &&
    /Deposit soon/.test(wallet) && /Withdraw soon/.test(wallet));

console.log(`Step455E: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
