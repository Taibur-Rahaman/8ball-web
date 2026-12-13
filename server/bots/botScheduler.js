// ============================================================
// BOT SCHEDULING — co-founder decision 11 (13 Dec 2026): NO
// peak hours.
// ============================================================
//
// Bots fill whenever a queue needs them, at any hour — entering
// the platform must always feel like many players are available.
// There is no peak/off-peak distinction and no hour is ever
// consulted. The only gate is the player's auto-matching toggle:
// auto-match OFF still means never a bot.
//
// hourUtc / livePlayers / tierLivePlayers are accepted for call
// compatibility and deliberately ignored.

export function shouldFillWithBot({ autoMatchOn = true } = {}) {
    if (!autoMatchOn) {
        return { fillWithBot: false, reason: "auto-match off — bots only fill auto-matched queues" };
    }
    return { fillWithBot: true, reason: "bot fills the queue — no peak hours, any hour" };
}
