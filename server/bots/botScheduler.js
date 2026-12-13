// ============================================================
// BOT SCHEDULING (WS3, 2026-12-12) — plan §7 / §9 / §10
// ============================================================
//
// Bots fill the lobby at off-peak hours and in low-liquidity
// tiers first; peak hours prefer real players. This is the pure
// decision — when to offer a bot as a matchmaking fill — not the
// matchmaking itself: the matchmaking workstream calls
// shouldFillWithBot() and decides what to do with the answer.
//
//   hourUtc          hour of day in UTC (0-23)
//   livePlayers      real players currently online
//   tierLivePlayers  real players online in the requested tier
//   autoMatchOn      the player's auto-matching toggle (§8); a bot
//                    is only ever offered when it is ON
//
// Peak is 16:00-22:00 UTC (evening play). Off-peak is everything
// else. The thresholds are deliberately conservative: one real
// player online anywhere is enough to prefer waiting for a real
// match at peak, while an empty lobby at any hour gets a bot so
// a new player never waits (§9 liquidity fix).

export const BOT_PEAK_HOURS_UTC = Object.freeze([16, 17, 18, 19, 20, 21, 22]);
export const BOT_PEAK_MIN_REAL_PLAYERS_IN_TIER = 3;

export function isPeakHour(hourUtc) {
    return BOT_PEAK_HOURS_UTC.includes(Number(hourUtc));
}

export function shouldFillWithBot({ hourUtc, livePlayers = 0, tierLivePlayers = 0, autoMatchOn = true } = {}) {
    if (!autoMatchOn) {
        return { fillWithBot: false, reason: "auto-match off — bots only fill auto-matched queues" };
    }
    if (livePlayers <= 1) {
        return { fillWithBot: true, reason: "no real players online — bot fills so nobody waits" };
    }
    if (tierLivePlayers === 0) {
        return { fillWithBot: true, reason: "no real players in this tier — bot fills the tier" };
    }
    if (isPeakHour(hourUtc)) {
        if (tierLivePlayers >= BOT_PEAK_MIN_REAL_PLAYERS_IN_TIER) {
            return { fillWithBot: false, reason: "peak hours with real players in tier — prefer real players" };
        }
        return { fillWithBot: true, reason: "peak hours but tier is thin — bot fills while queue waits" };
    }
    return { fillWithBot: true, reason: "off-peak hours — bots fill the lobby first" };
}
