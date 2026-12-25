// Step414 pin: bonus settlement wiring (lock split, per-part
// settle/void/refund, profit to cash, bonus never withdrawable).
import "./support/severApplicationDatabase.js"; // Step410: sever before any pool-reaching import
import fs from "fs";
import BonusWalletService from "../services/BonusWalletService.js";
import { splitStake, canWithdraw, bonusConfig }
    from "../../shared/wallet/bonusBalance.js";
import { MemoryChallengeStore } from "../services/ChallengeService.js";
let pass = 0, fail = 0;
const eq = (name, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    console.log((ok ? "PASS " : "FAIL ") + name +
        (ok ? "" : ` got=${JSON.stringify(got)} want=${JSON.stringify(want)}`));
    ok ? pass++ : fail++;
};
const B = BonusWalletService;
// defaults: bonus-first, profit cash, wagering 0, expiry 30, max 100%
eq("defaults", bonusConfig({}), { stakeOrder: "BONUS_FIRST",
    profitTo: "CASH", wageringMultiplier: 0, expiryDays: 30,
    maxBonusStakePercent: 100 });
// escrow parts: recorded split + legacy all-cash
eq("parts recorded", B.escrowParts({ amount: 80, cash_amount: 20, bonus_amount: 60 }),
    { amount: 80, cashPart: 20, bonusPart: 60 });
eq("parts legacy null cash", B.escrowParts({ amount: 80, cash_amount: null, bonus_amount: 0 }),
    { amount: 80, cashPart: 80, bonusPart: 0 });
let threw = false;
try { B.escrowParts({ amount: 80, cash_amount: 20, bonus_amount: 50 }); }
catch { threw = true; }
eq("parts sum mismatch throws", threw, true);
// win: stake own accounts, profit cash
eq("settlePayout win profit cash",
    B.settlePayout({ cashPart: 20, bonusPart: 60 }, 144),
    { cashCredit: 84, bonusCredit: 60, consumedCash: 0, consumedBonus: 0 });
// payout below stake: shortfall consumes bonus first
eq("settlePayout shortfall bonus-first",
    B.settlePayout({ cashPart: 20, bonusPart: 60 }, 50),
    { cashCredit: 20, bonusCredit: 30, consumedCash: 0, consumedBonus: 30 });
// pooled segment: bonus consumed first
eq("segment bonus-first",
    B.segmentParts({ amount: 100, cash_amount: 40, bonus_amount: 60, released_amount: 50 }, 30),
    { cashPart: 20, bonusPart: 10, stakeCashPart: 40, stakeBonusPart: 60 });
eq("remaining parts",
    B.remainingParts({ amount: 100, cash_amount: 40, bonus_amount: 60, released_amount: 80 }),
    { amount: 20, cashPart: 20, bonusPart: 0 });
// cash-short refused even when total covers (max-bonus cap)
eq("cash-short split refused",
    splitStake({ cash: 10, bonus: 1000, stake: 50,
        config: bonusConfig({ BONUS_MAX_STAKE_PERCENT: "50" }) }).ok, false);
eq("bonus-only stake ok at 100% cap",
    B.splitForStake({ cash: 0, bonus: 50 }, 50, {}),
    { ok: true, cashPart: 0, bonusPart: 50 });
// withdrawal: bonus-only and cash-short both refused
eq("bonus-only withdraw refused", canWithdraw({ cash: 0, bonus: 1000000, amount: 1 }), false);
eq("cash-short withdraw refused", canWithdraw({ cash: 10, bonus: 1000, amount: 50 }), false);
eq("cash withdraw ok", canWithdraw({ cash: 50, bonus: 1000, amount: 50 }), true);

// memory challenge integration: bonus-first lock -> win
{
    const store = new MemoryChallengeStore();
    store.seedPlayer("a", { available: 20, bonus: 60 });
    store.seedPlayer("b", { available: 80, bonus: 0 });
    const ea = await store.lockFee(null, "a", 80, "ch1");
    const eb = await store.lockFee(null, "b", 80, "ch1");
    eq("challenge lock split a", [ea.cashPart, ea.bonusPart], [20, 60]);
    eq("challenge lock split b", [eb.cashPart, eb.bonusPart], [80, 0]);
    eq("challenge locked a", [store.wallets.get("a").available,
        store.wallets.get("a").locked, store.wallets.get("a").bonus,
        store.wallets.get("a").bonusLocked], [0, 20, 0, 60]);
    // pot 160, payout 144 (10% fee): a wins, profit 64 to cash
    await store.settleToWinner(null, "ch1", "a", 144, 0);
    const a = store.wallets.get("a"), b = store.wallets.get("b");
    eq("challenge win a cash/bonus", [a.available, a.bonus, a.locked, a.bonusLocked],
        [84, 60, 0, 0]);
    eq("challenge loss b consumed", [b.available, b.locked, b.bonusLocked], [0, 0, 0]);
}
// memory challenge refund returns own accounts
{
    const store = new MemoryChallengeStore();
    store.seedPlayer("a", { available: 20, bonus: 60 });
    const e = await store.lockFee(null, "a", 80, "ch2");
    await store.refundEscrow(null, e);
    const a = store.wallets.get("a");
    eq("challenge refund own accounts",
        [a.available, a.bonus, a.locked, a.bonusLocked], [20, 60, 0, 0]);
}
// source pins: every lock path splits + records parts; every
// settle/refund path is per-part; withdrawal stays cash-only.
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
for (const [name, path] of [
    ["MatchService", "../services/MatchService.js"],
    ["WalletService", "../services/WalletService.js"],
    ["ChallengeService", "../services/ChallengeService.js"],
    ["TournamentService", "../services/TournamentService.js"]]) {
    const src = read(path);
    eq(name + " splitForStake+cash_amount",
        src.includes("splitForStake") && src.includes("cash_amount") &&
        src.includes("bonus_amount"), true);
}
for (const [name, path] of [
    ["MatchSettlementService", "../services/MatchSettlementService.js"],
    ["MatchVoidService", "../services/MatchVoidService.js"],
    ["MatchmakingService", "../services/MatchmakingService.js"],
    ["EscrowService", "../wallet/EscrowService.js"]]) {
    const src = read(path);
    eq(name + " per-part escrowParts",
        src.includes("escrowParts") || src.includes("segmentParts"), true);
}
eq("settlement profit cash via settlePayout",
    read("../services/MatchSettlementService.js").includes("settlePayout"), true);
eq("withdrawal bonus excluded",
    read("../payments/WithdrawalService.js")
        .includes("bonus_balance is deliberately NOT selected"), true);
eq("reconciliation split chains",
    read("../wallet/LedgerReconciliation.js").includes("bonus_outstanding") &&
    read("../wallet/LedgerReconciliation.js").includes("account_type"), true);
const mig = read("../../database/migrations/081_bonus_balance.sql");
eq("migration parts sum + backfill",
    mig.includes("escrow_parts_sum_check") &&
    mig.includes("cash_amount = amount - bonus_amount"), true);
console.log(`Step414BonusWire: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
