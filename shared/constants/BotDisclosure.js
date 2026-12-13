// ============================================================
// BOT MATCH DISCLOSURE (plan §6 / §7) — shared constant
// ============================================================
//
// The one player-facing disclosure for bot matches. It lives
// here, in shared/constants, so the server (which sends it in
// the matchmaking payloads) and the client (which shows it in
// the lobby before the player joins a queue that may fill with
// a bot) read the SAME literal — no second copy to drift.
//
// Required before ANY paid bot match (plan §6/§7): a bot or
// stake-scaled match must never be presented as a fair 50/50
// match against a real player. The AI level for the match is
// shown before it starts (the pre-match screen), never the
// hidden point and never the hidden-point band.

export const BOT_MATCH_DISCLOSURE = "You may be matched with an AI player. " +
    "AI difficulty adapts to your skill and to the stake tier, and the house " +
    "targets winning most matches — roughly 60-70% at normal stakes and more " +
    "at higher stakes. This is not a fair 50/50 match. The AI level for this " +
    "match is shown before you join.";
