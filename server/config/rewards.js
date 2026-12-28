// ============================================================
// REWARDS + ECONOMY CONFIG (2026-12-12, plan §9/§12/§13)
// ============================================================
//
// The plan's FACT: there is NO separate coin currency today. The
// wallet is USDT (real money); CoinFlow.js is only a visual. This
// file is the single source of truth for the new, strictly
// separate Coins currency and for every reward in §12/§13.
//
// ---- THE SEPARATION IS THE WHOLE POINT ----
//   USDT  = real money. Deposit / win / withdraw. Daily rewards
//           NEVER give USDT, Coins NEVER convert to USDT and can
//           NEVER be withdrawn. CoinsService.withdraw() and
//           .convertToUsdt() exist only to refuse, loudly.
//   Coins = free play currency. Earned ONLY by playing, daily
//           login, missions and season-end tier rewards. Spent ONLY on practice entry,
//           temporary skin rental, free-bracket challenge entry
//           and cue-skin trial. Coins live in coin_balances /
//           coin_transactions (migration 052 — renumbered from
//           049, 2026-12-12; 049 is challenges) — never in wallets
//           or wallet_transactions, so no reconciler, withdrawal
//           or ledger check can ever see them as money.
//
// A skin is a look. Nothing in server/game reads this file, and
// no skin — temporary, rare or board — changes aim, power, spin
// or any rule. Temporary skins EXPIRE: the row in temporary_skins
// carries expires_at, list() only returns unexpired rows, and
// equip() refuses an expired one.
//
// ---- OPEN DEFAULTS (plan §12/§13: Sir has not set these) ----
// Every number below marked OPEN DEFAULT is a starting value the
// owner picked by default, not a decided price. They are all in
// this one file so changing one is a one-line change, and the
// summary (ws4-rewards-summary.md) lists each for his decision.

import { UNITS_PER_USDT } from "./stakes.js";

/** Coins are whole numbers; never fractional, never negative. */
export const COIN = Object.freeze({ MIN_EARN: 1 });

/** What Coins may be spent on, and the server-side price of each. */
export const COIN_USES = Object.freeze({
    // OPEN DEFAULT prices — see the note above.
    PRACTICE_ENTRY: Object.freeze({ coins: 50, label: "Practice entry" }),
    SKIN_RENTAL_PER_DAY: Object.freeze({ coins: 100, label: "Temporary skin rental, per day" }),
    FREE_BRACKET_ENTRY: Object.freeze({ coins: 200, label: "Free-bracket challenge entry" }),
    CUE_TRIAL: Object.freeze({ coins: 150, label: "Cue-skin trial (1 day)" }),
    // Wave 24-B: donating to a clubmate's gift request
    // transfers exactly this many Coins (ClubService).
    CLUB_GIFT: Object.freeze({ coins: 50, label: "Club gift donation" })
});

/** Sources Coins may be earned from. Nothing else may credit Coins.
 *  SEASON (2026-12-13, Worker D): the season-end tier-reward
 *  grant source for the future rollover job. Grant/earn only —
 *  never a spend, withdraw or convert path. It carries NO amount
 *  here: the amount paid is whatever SeasonService.rewardForTier()
 *  specifies for the player's finishing tier (SEASON_REWARDS in
 *  server/services/SeasonService.js) — no tier amount is invented
 *  in this file. Consistent with the existing "SEASON" entries in
 *  TEMP_SKIN_SOURCES and TEMP_SKIN_DURATIONS.SEASON_REWARD. */
export const COIN_EARN_SOURCES = Object.freeze([
    "PLAY", "DAILY_LOGIN", "MISSION", "MYSTERY_BOX", "WIN_STREAK", "SEASON",
    // Wave 24-B: club gift received (a transfer, paired with
    // the CLUB_GIFT spend) and weekly club-league Coins prize.
    // Coins only - never USDT, never withdrawable.
    "CLUB_GIFT", "CLUB_LEAGUE",
    // Step460O: invite-code signup reward (admin window).
    // Coins only - never USDT, never withdrawable.
    "INVITE"
]);

/** Coins for playing. OPEN DEFAULTS. */
export const COIN_PLAY_REWARDS = Object.freeze({
    PER_MATCH_PLAYED: 20,
    PER_MATCH_WON: 50,
    PER_WIN_STREAK_STEP: 25
});

// ------------------------------------------------------------
// Daily rewards — 7-day cycle, plan §13 verbatim.
// Streak resets if a day is missed (DailyRewardsService).
// Day numbers are the cycle day: ((streak - 1) % 7) + 1.
// ------------------------------------------------------------

export const DAILY_REWARDS = Object.freeze([
    Object.freeze({ day: 1, coins: 100, practiceTickets: 0, freeChallengeEntries: 0, skinDays: 0 }),
    Object.freeze({ day: 2, coins: 200, practiceTickets: 1, freeChallengeEntries: 0, skinDays: 0 }),
    Object.freeze({ day: 3, coins: 0, practiceTickets: 0, freeChallengeEntries: 0, skinDays: 1 }),
    Object.freeze({ day: 4, coins: 500, practiceTickets: 0, freeChallengeEntries: 0, skinDays: 0 }),
    Object.freeze({ day: 5, coins: 0, practiceTickets: 0, freeChallengeEntries: 0, skinDays: 3 }),
    Object.freeze({ day: 6, coins: 0, practiceTickets: 0, freeChallengeEntries: 1, skinDays: 0 }),
    Object.freeze({ day: 7, coins: 1000, practiceTickets: 0, freeChallengeEntries: 0, skinDays: 7 })
]);

/** Which catalog skins a daily-reward skin day may grant, by cycle day. */
export const DAILY_SKIN_POOL = Object.freeze({
    3: Object.freeze(["midnight", "crimson", "ocean"]),
    5: Object.freeze(["neon", "royal-gold"]),
    // Day 7 is the rare skin: an earned cue, never sold.
    7: Object.freeze(["streak-7"])
});

/** 7 days in a row = a mystery box (the weekly-mission box
 *  shares the roller): Coins, temporary skin, badge or
 *  avatar - NEVER USDT. Odds + badge/avatar pools live in
 *  server/config/badges.js (MYSTERY_BOX_ODDS, published in
 *  the rewards UI); the Coin/skin options stay here. */
export const MYSTERY_BOX = Object.freeze({
    COIN_OPTIONS: Object.freeze([250, 500, 1000]),
    SKIN_OPTIONS: Object.freeze([
        Object.freeze({ skinId: "neon", days: 3 }),
        Object.freeze({ skinId: "royal-gold", days: 3 }),
        Object.freeze({ skinId: "streak-7", days: 7 })
    ])
});

// ------------------------------------------------------------
// Temporary skins — PUBG-style, plan §12.
// ------------------------------------------------------------

/** Durations a win may grant, in days. Sources decide which. */
export const TEMP_SKIN_DURATIONS = Object.freeze({
    MATCH_WIN: 3,
    WIN_STREAK_3: 3,
    WIN_STREAK_5: 7,
    TOURNAMENT_WIN: 7,
    SEASON_REWARD: 7,
    MISSION: 3,
    BEST_SHOT_PRIZE: 3,
    // 2026-12-14 (co-founder decision #13): time-window deposit
    // reward. See DEPOSIT_WINDOW_REWARD below.
    DEPOSIT_WINDOW: 7
});

/** Sources a temporary_skins row may carry (migration 052 CHECK,
 *  extended by migration 057 with DEPOSIT_WINDOW and by 058
 *  with SPEND_RARITY). */
export const TEMP_SKIN_SOURCES = Object.freeze([
    "DAILY_REWARD", "MATCH_WIN", "WIN_STREAK", "TOURNAMENT",
    "SEASON", "MISSION", "BEST_SHOT", "SKIN_RENTAL", "MYSTERY_BOX",
    "DEPOSIT_WINDOW", "SPEND_RARITY", "WEEKLY_BOX"
]);

// ------------------------------------------------------------
// Rare skins by spend — plan §12. OPEN DEFAULT thresholds.
// ------------------------------------------------------------
//
// Higher lifetime spend = rarer skin. The thresholds below are
// DEFAULTS Sir has not set: total USDT a player has ever spent
// in the shop (cue skins + board designs), in minor units.
// A spend skin is granted once, the first time the player crosses
// its threshold, as a TEMPORARY skin (7 days) — permanent rare
// skins are not promised anywhere in the plan.
// WIRED 2026-12-14: RareSkinService.grantForLifetimeSpend runs
// behind a SAVEPOINT in both shop purchase paths; claim rows in
// rare_skin_grants (migration 058) enforce once per tier, ever.

export const RARITY_TIERS = Object.freeze([
    Object.freeze({ tier: "common", minSpendUnits: 0, skinId: "classic" }),
    Object.freeze({ tier: "rare", minSpendUnits: 10 * UNITS_PER_USDT, skinId: "neon" }),
    Object.freeze({ tier: "epic", minSpendUnits: 50 * UNITS_PER_USDT, skinId: "royal-gold" }),
    Object.freeze({ tier: "legendary", minSpendUnits: 200 * UNITS_PER_USDT, skinId: "streak-30" })
]);

export const SPEND_SKIN_DAYS = 7;

// ------------------------------------------------------------
// Best-shot prize for the loser — plan §12.
// ------------------------------------------------------------

export const BEST_SHOT = Object.freeze({
    // A shot must score at least this (0-100) to count as genuinely good.
    MIN_SCORE: 75,
    // ...and the loser must have at least this many other good shots
    // (score >= SUPPORT_MIN) across their last few matches, so one
    // lucky pot alone never wins the prize.
    MIN_SUPPORTING_MATCHES: 2,
    SUPPORT_MIN_SCORE: 60,
    LOOKBACK_MATCHES: 3,
    // The prize is a 3-day temporary skin — small vs any real loss.
    SKIN_DAYS: 3,
    // Only losses of at least this much stake qualify at all.
    MIN_LOSS_UNITS: 1 * UNITS_PER_USDT,
    MESSAGE: "You played such a great shot"
});

// ------------------------------------------------------------
// Time-window deposit reward skins — co-founder decision #13
// (2026-12-13): NO peak-hour reward skins; instead, deposit
// inside a configured time window and get a skin. The
// best-shot prize above stays as it is.
// ------------------------------------------------------------
//
// ---- INERT TODAY, BY CONSTRUCTION ----
// Deposits are OFF (server/config/deposits.js allowlist is []
// by Sir's 2026-12-13 decision) and this reward is DISABLED
// with NO window configured. Both facts independently mean
// nothing can be granted: the grant path is only reached from
// an actually credited deposit (PaymentCreditProcessor, after
// wallet.credit), and even then this config refuses. Turning
// it on is a deliberate two-part act for when deposits return:
// set a window here AND enabled: true. This file never reads
// the deposit allowlist and cannot re-enable deposits.
//
// ---- WINDOW SEMANTICS ----
// One window at a time, in UTC (the server's day is UTC
// everywhere else — DailyRewardsService). The window is
// [windowStartUtc, windowEndUtc): start INCLUSIVE, end
// EXCLUSIVE, so back-to-back windows never double-count the
// boundary instant. Instants are ISO-8601 UTC strings; an
// unparseable, empty or inverted window refuses (fail closed).
//
// ---- ONE GRANT PER USER PER WINDOW ----
// Not per deposit: splitting one deposit into many inside the
// window must not farm extensions. Enforced durably by
// deposit_window_skin_grants UNIQUE (user_id, window_key)
// (migration 057), where window_key is the normalised
// "start/end" pair — reconfiguring a different window is a
// different promotion and may grant again.
//
// OPEN DEFAULTS (Sir has not set these): skin, duration and
// the minimum qualifying deposit. The minimum exists so a
// dust deposit cannot claim the skin; 10 USDT matches the
// first rarity threshold above. All three are one-line
// changes here.

export const DEPOSIT_WINDOW_REWARD = Object.freeze({
    enabled: false,
    windowStartUtc: null,
    windowEndUtc: null,
    // OPEN DEFAULTS — see the note above.
    skinId: "neon",
    skinDays: TEMP_SKIN_DURATIONS.DEPOSIT_WINDOW,
    minDepositUnits: 10 * UNITS_PER_USDT
});

/**
 * Is a deposit credited at `nowMs` inside the configured
 * window, and for enough? Pure; fail-closed on any malformed
 * config. Returns { eligible, reason, windowKey? }.
 */
export function depositWindowRewardAt(
    nowMs, amountUnits, config = DEPOSIT_WINDOW_REWARD) {

    if (!config || config.enabled !== true) {
        return { eligible: false, reason: "DISABLED" };
    }

    const startMs = Date.parse(config.windowStartUtc);
    const endMs = Date.parse(config.windowEndUtc);

    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) ||
        endMs <= startMs) {
        return { eligible: false, reason: "NO_WINDOW" };
    }

    if (!Number.isFinite(nowMs) || nowMs < startMs || nowMs >= endMs) {
        return { eligible: false, reason: "OUTSIDE_WINDOW" };
    }

    if (!Number.isSafeInteger(amountUnits) ||
        amountUnits < config.minDepositUnits) {
        return { eligible: false, reason: "BELOW_MINIMUM" };
    }

    return {
        eligible: true,
        reason: "IN_WINDOW",
        windowKey:
            new Date(startMs).toISOString() + "/" +
            new Date(endMs).toISOString()
    };

}

// ------------------------------------------------------------
// Board (table) designs — plan §12. Permanent, not temporary.
// ------------------------------------------------------------

export const BOARD_DESIGNS = Object.freeze([
    Object.freeze({ id: "classic-green", name: "Classic Green", priceUnits: 0, priceCoins: 0 }),
    // OPEN DEFAULT prices — Sir has not set permanent board prices.
    Object.freeze({ id: "walnut", name: "Walnut Wood", priceUnits: 5 * UNITS_PER_USDT, priceCoins: 0 }),
    Object.freeze({ id: "mahogany", name: "Mahogany Wood", priceUnits: 10 * UNITS_PER_USDT, priceCoins: 0 }),
    Object.freeze({ id: "midnight-blue", name: "Midnight Blue", priceUnits: 15 * UNITS_PER_USDT, priceCoins: 0 }),
    Object.freeze({ id: "royal-gold-board", name: "Royal Gold", priceUnits: 25 * UNITS_PER_USDT, priceCoins: 0 })
]);

export function findBoardDesign(id) {
    if (typeof id !== "string") {
        return null;
    }
    return BOARD_DESIGNS.find((d) => d.id === id) || null;
}

export function isFreeBoardDesign(design) {
    return Boolean(design) && design.priceUnits === 0;
}

/** Rarity tier for a lifetime spend, highest tier reached. Pure. */
export function rarityForSpend(spendUnits) {
    let tier = RARITY_TIERS[0];
    for (const candidate of RARITY_TIERS) {
        if (spendUnits >= candidate.minSpendUnits) {
            tier = candidate;
        }
    }
    return tier;
}

/** The daily reward for a cycle day (1-7). Pure. */
export function dailyRewardFor(cycleDay) {
    return DAILY_REWARDS.find((r) => r.day === cycleDay) || null;
}

/** Cycle day (1-7) for a streak length. Pure. */
export function cycleDayFor(streak) {
    return ((streak - 1) % 7) + 1;
}
