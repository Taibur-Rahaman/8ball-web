// Step410 merge pin: money rails x bonus segregation.
// Deposit credit = cash only; withdrawal reserve = cash only;
// bonus never satisfies a withdrawal; money OFF by default.
import fs from "node:fs";
import { canWithdraw } from "../../shared/wallet/bonusBalance.js";
let passed=0, failed=0;
const check=(n,c,d="")=>{ if(c){passed++;console.log("  PASS",n);} else {failed++;console.log("  FAIL",n,d);} };
const read=(p)=>fs.readFileSync(new URL("../../"+p, import.meta.url),"utf8");

const wallet=read("server/services/WalletService.js");
const credit=wallet.slice(wallet.indexOf("static async credit("),
    wallet.indexOf("static async debit("));
check("deposit credit writes available_balance only",
    /available_balance = \$1/.test(credit) &&
    !/bonus_balance|bonus_locked/.test(
        credit.replace(/\/\/[^\n]*/g,"").replace(/\/\*[\s\S]*?\*\//g,"")));
check("deposit credit ledger row is explicitly CASH",
    /account_type[\s\S]{0,200}'CASH'/.test(credit));
const processor=read("server/payments/PaymentCreditProcessor.js");
check("IPN credit path calls wallet.credit (cash boundary)",
    /await wallet\.credit\(/.test(processor) &&
    !/grantBonus|bonus_balance/.test(processor));
const withdrawal=read("server/payments/WithdrawalService.js");
check("withdrawal reserve selects cash only, bonus not selected",
    /SELECT available_balance/.test(withdrawal) &&
    /CASH ONLY/.test(withdrawal) &&
    !/SELECT[^;]*bonus_balance/.test(withdrawal));
check("bonus-only wallet cannot withdraw",
    canWithdraw({cash:0, bonus:1000000, amount:1}) === false);
check("cash-short + bonus-rich cannot withdraw the shortfall",
    canWithdraw({cash:5, bonus:1000000, amount:6}) === false &&
    canWithdraw({cash:6, bonus:0, amount:6}) === true);
check("deposit allowlist empty (money OFF)",
    /SUPPORTED_DEPOSIT_NETWORKS = Object\.freeze\(\[\]\)/
        .test(read("server/config/deposits.js")));
check("payout allowlist empty (money OFF)",
    /SUPPORTED_PAYOUT_NETWORKS = Object\.freeze\(\[\]\)/
        .test(read("server/payments/PayoutProviderContract.js")));
check("migrations 081 bonus / 082 admin / 083 money in order",
    fs.existsSync(new URL("../../database/migrations/081_bonus_balance.sql", import.meta.url)) &&
    fs.existsSync(new URL("../../database/migrations/082_admin_ops.sql", import.meta.url)) &&
    fs.existsSync(new URL("../../database/migrations/083_money_rails.sql", import.meta.url)));
console.log(`Step410MoneyBonusSegregation: ${passed} passed, ${failed} failed`);
process.exit(failed?1:0);
