// Step411: CASH vs BONUS separation (pure, integer units).
// CASH = deposits + winnings, withdrawable. BONUS = promotional,
// NEVER withdrawable, never counts toward a withdrawal.
export const ACCOUNT = Object.freeze({ CASH: "CASH", BONUS: "BONUS" });
export const BONUS_DEFAULTS = Object.freeze({
    stakeOrder: "BONUS_FIRST",      // Sir to confirm
    profitTo: "CASH",               // Sir to confirm
    wageringMultiplier: 0,          // 0 = profit is cash at once
    expiryDays: 30,
    maxBonusStakePercent: 100
});
export function bonusConfig(env = {}) {
    const pct = Number(env.BONUS_MAX_STAKE_PERCENT);
    const days = Number(env.BONUS_EXPIRY_DAYS);
    const wag = Number(env.BONUS_WAGERING_MULTIPLIER);
    return Object.freeze({
        stakeOrder: env.BONUS_STAKE_ORDER === "CASH_FIRST" ? "CASH_FIRST" : "BONUS_FIRST",
        profitTo: env.BONUS_PROFIT_TO === "BONUS" ? "BONUS" : "CASH",
        wageringMultiplier: Number.isFinite(wag) && wag >= 0 ? wag : 0,
        expiryDays: Number.isInteger(days) && days > 0 ? days : 30,
        maxBonusStakePercent: Number.isFinite(pct) && pct >= 0 && pct <= 100 ? pct : 100
    });
}
const int = (v, name) => { if (!Number.isSafeInteger(v) || v < 0) throw new Error(name + " must be a non-negative integer"); return v; };
export function splitStake({ cash, bonus, stake, config = BONUS_DEFAULTS }) {
    int(cash, "cash"); int(bonus, "bonus"); int(stake, "stake");
    if (stake === 0) return Object.freeze({ ok: true, cashPart: 0, bonusPart: 0 });
    const cap = Math.floor(stake * config.maxBonusStakePercent / 100);
    let bonusPart, cashPart;
    if (config.stakeOrder === "CASH_FIRST") {
        cashPart = Math.min(cash, stake);
        bonusPart = Math.min(bonus, cap, stake - cashPart);
        cashPart = stake - bonusPart;
    } else {
        bonusPart = Math.min(bonus, cap, stake);
        cashPart = stake - bonusPart;
    }
    if (cashPart > cash || bonusPart > bonus)
        return Object.freeze({ ok: false, code: "INSUFFICIENT_FUNDS", cashPart, bonusPart });
    return Object.freeze({ ok: true, cashPart, bonusPart });
}
// outcome WIN: stake parts return to their own accounts, profit per config.
// LOSS: both parts consumed (bonus first by construction of split).
// VOID/REFUND: each part returns to its own account, no profit.
export function settleStake({ cashPart, bonusPart, outcome, profit = 0, config = BONUS_DEFAULTS }) {
    int(cashPart, "cashPart"); int(bonusPart, "bonusPart"); int(profit, "profit");
    if (outcome === "LOSS") return Object.freeze({ cashCredit: 0, bonusCredit: 0, consumedCash: cashPart, consumedBonus: bonusPart });
    if (outcome === "VOID" || outcome === "REFUND")
        return Object.freeze({ cashCredit: cashPart, bonusCredit: bonusPart, consumedCash: 0, consumedBonus: 0 });
    if (outcome === "WIN") {
        const toBonus = config.profitTo === "BONUS" || config.wageringMultiplier > 0;
        return Object.freeze({
            cashCredit: cashPart + (toBonus ? 0 : profit),
            bonusCredit: bonusPart + (toBonus ? profit : 0),
            consumedCash: 0, consumedBonus: 0 });
    }
    throw new Error("unknown outcome " + outcome);
}
export function withdrawableUnits({ cash }) { return int(cash, "cash"); }
export function canWithdraw({ cash, bonus, amount }) {
    int(amount, "amount");
    // bonus deliberately ignored: bonus-only can never withdraw.
    return amount > 0 && amount <= withdrawableUnits({ cash });
}
export function balancesView({ cash, cashLocked = 0, bonus, bonusLocked = 0 }) {
    int(cash, "cash"); int(bonus, "bonus"); int(cashLocked, "cashLocked"); int(bonusLocked, "bonusLocked");
    return Object.freeze({ cash, cashLocked, bonus, bonusLocked,
        total: cash + cashLocked + bonus + bonusLocked, withdrawable: cash });
}
