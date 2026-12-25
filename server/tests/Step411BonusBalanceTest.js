// Step411 pin: cash/bonus separation pure rules + migration/UI pins.
import fs from "fs";
import { splitStake, settleStake, canWithdraw, balancesView, bonusConfig }
    from "../../shared/wallet/bonusBalance.js";
import { toBalanceModel } from "../../src/wallet/WalletModel.js";
let pass = 0, fail = 0;
const eq = (name, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : ` got=${JSON.stringify(got)} want=${JSON.stringify(want)}`));
    ok ? pass++ : fail++;
};
// bonus-first split
eq("bonus-first mixed", splitStake({cash:100,bonus:60,stake:80}), {ok:true,cashPart:20,bonusPart:60});
eq("bonus covers all", splitStake({cash:0,bonus:50,stake:50}), {ok:true,cashPart:0,bonusPart:50});
eq("insufficient total", splitStake({cash:10,bonus:10,stake:50}).ok, false);
eq("max bonus 50%", splitStake({cash:100,bonus:100,stake:80,config:bonusConfig({BONUS_MAX_STAKE_PERCENT:"50"})}), {ok:true,cashPart:40,bonusPart:40});
eq("cash-first", splitStake({cash:100,bonus:100,stake:80,config:bonusConfig({BONUS_STAKE_ORDER:"CASH_FIRST"})}), {ok:true,cashPart:80,bonusPart:0});
// settlement
eq("win profit to cash", settleStake({cashPart:20,bonusPart:60,outcome:"WIN",profit:72}), {cashCredit:92,bonusCredit:60,consumedCash:0,consumedBonus:0});
eq("win wagering profit to bonus", settleStake({cashPart:20,bonusPart:60,outcome:"WIN",profit:72,config:bonusConfig({BONUS_WAGERING_MULTIPLIER:"3"})}), {cashCredit:20,bonusCredit:132,consumedCash:0,consumedBonus:0});
eq("loss consumes both", settleStake({cashPart:20,bonusPart:60,outcome:"LOSS"}), {cashCredit:0,bonusCredit:0,consumedCash:20,consumedBonus:60});
eq("void returns own accounts", settleStake({cashPart:20,bonusPart:60,outcome:"VOID"}), {cashCredit:20,bonusCredit:60,consumedCash:0,consumedBonus:0});
// withdrawal: bonus never counts
eq("bonus-only withdraw refused", canWithdraw({cash:0,bonus:1000000,amount:1}), false);
eq("total enough cash short refused", canWithdraw({cash:10,bonus:1000,amount:50}), false);
eq("cash withdraw ok", canWithdraw({cash:50,bonus:1000,amount:50}), true);
eq("balances view", balancesView({cash:50,cashLocked:10,bonus:30,bonusLocked:5}),
   {cash:50,cashLocked:10,bonus:30,bonusLocked:5,total:95,withdrawable:50});
// config defaults fail-safe
eq("defaults", bonusConfig({}), {stakeOrder:"BONUS_FIRST",profitTo:"CASH",wageringMultiplier:0,expiryDays:30,maxBonusStakePercent:100});
eq("bad env falls back", bonusConfig({BONUS_EXPIRY_DAYS:"x",BONUS_MAX_STAKE_PERCENT:"999"}).expiryDays, 30);
// UI model
const m = toBalanceModel({available_balance:"5000000",locked_balance:"0",bonus_balance:"2000000",bonus_locked_balance:"0",currency:"USDT"});
eq("model cash/bonus/withdrawable", [m.cashUnits,m.bonusUnits,m.withdrawableUnits,m.totalUnits], [5000000,2000000,5000000,7000000]);
const old = toBalanceModel({available_balance:"100",locked_balance:"0",currency:"USDT"});
eq("pre-081 payload bonus 0", old.bonusUnits, 0);
// file pins
const mig = fs.readFileSync(new URL("../../database/migrations/081_bonus_balance.sql", import.meta.url), "utf8");
eq("migration bonus columns", mig.includes("bonus_balance") && mig.includes("bonus_grants") && mig.includes("account_type"), true);
const panel = fs.readFileSync(new URL("../../src/game3d/ui/WalletPanel.js", import.meta.url), "utf8");
eq("panel labels", panel.includes("cannot withdraw") && panel.includes('"Bonus"') && panel.includes('"Withdraw"'), true);
const svc = fs.readFileSync(new URL("../services/BonusWalletService.js", import.meta.url), "utf8");
eq("service idempotent+expiry+audit", svc.includes("idempotency_key") && svc.includes("expireBonuses") && svc.includes("account_type"), true);
console.log(`Step411BonusBalance: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
