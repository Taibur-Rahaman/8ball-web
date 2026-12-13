// ============================================================
// SEASONS + BATTLE PASS - skeleton (WS5, 2026-12-12)
// ============================================================
//
// Plan §9: monthly season, tier rewards (cues, Coins, frames),
// season reset of the VISIBLE rank only - the hidden skill
// point stays.
//
// ---- THE RULE THAT MATTERS ----
// rollover() takes a player's visible rating back to the base
// (1000) and returns the hidden point UNCHANGED. The hidden
// point is the skill workstream's number; this module never
// reads it, never writes it, never derives anything from it.
// A reset that moved the hidden point would silently re-rank
// every player once a month and break auto-matching (§8).
//
// ---- TIERS ----
// Bands on the visible rating at season end. The reward is
// decided by the band the player FINISHED in, not the band
// they start the next season in (everyone starts Bronze).
//
// Rewards are Coins + a cue skin id from server/config/
// cueSkins.js (real ids only) + a profile-frame id. Frames do
// not exist in the client yet: the id is recorded on the
// player's season record and the frame UI reads it when it
// lands. A frame is cosmetic only - never a stat.

export const SEASON_BASE_RATING = 1000;

/** "2026-12" for a December 2026 season. UTC month. */
export function seasonIdFor(date = new Date()) {
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) {
        return null;
    }
    const month = String(d.getUTCMonth() + 1).padStart(2, "0");
    return `${d.getUTCFullYear()}-${month}`;
}

/** First day of the NEXT season (UTC), i.e. this season's end. */
export function seasonEndsAt(date = new Date()) {
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) {
        return null;
    }
    return new Date(
        Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString();
}

/** Visible-rating band at season end. */
export function tierForRating(rating) {
    if (!Number.isFinite(rating)) {
        return "BRONZE";
    }
    if (rating >= 1700) {
        return "DIAMOND";
    }
    if (rating >= 1400) {
        return "GOLD";
    }
    if (rating >= 1200) {
        return "SILVER";
    }
    return "BRONZE";
}

/**
 * What a tier earns at season end. Coins only - never USDT
 * (plan §13). cueSkin ids are real ids from
 * server/config/cueSkins.js. frame ids are cosmetic profile
 * frames; the frame UI does not exist yet, so the id is
 * recorded, not rendered.
 */
export const SEASON_REWARDS = Object.freeze({
    BRONZE: Object.freeze({
        coins: 500, cueSkin: null, frame: "frame-bronze"
    }),
    SILVER: Object.freeze({
        coins: 1000, cueSkin: "midnight", frame: "frame-silver"
    }),
    GOLD: Object.freeze({
        coins: 2500, cueSkin: "royal-gold", frame: "frame-gold"
    }),
    DIAMOND: Object.freeze({
        coins: 5000, cueSkin: "neon", frame: "frame-diamond"
    })
});

export function rewardForTier(tier) {
    return SEASON_REWARDS[tier] || SEASON_REWARDS.BRONZE;
}

/**
 * Season rollover, pure. One player in, one record out:
 *
 *   { userId, seasonId, previousRating, tier, reward,
 *     rating: 1000, hiddenPoint: <unchanged> }
 *
 * `player.hiddenPoint` is carried through untouched - the
 * function does not know what a hidden point is, only that
 * the value it was given must come back identical. A caller
 * that passes no hidden point gets `undefined` back, never a
 * number invented here.
 *
 * Grants are NOT paid here: the caller (a scheduled job, once
 * it exists) pays reward.coins through the Postgres Coins
 * ledger (CoinsService, via a CoinsLedger) and the
 * cue skin through CueSkinService. This function decides, it
 * does not move anything - so a dry run and the real run
 * cannot drift apart.
 */
export function rolloverPlayer(player, date = new Date()) {

    if (!player || typeof player.userId !== "string") {
        return null;
    }

    const previousRating = Number.isFinite(player.rating)
        ? player.rating
        : SEASON_BASE_RATING;

    const tier = tierForRating(previousRating);

    return {
        userId: player.userId,
        seasonId: seasonIdFor(date),
        previousRating,
        tier,
        reward: rewardForTier(tier),
        rating: SEASON_BASE_RATING,
        hiddenPoint: player.hiddenPoint
    };

}

/** Rollover for a list of players. Skips invalid entries. */
export function rolloverPlayers(players, date = new Date()) {

    if (!Array.isArray(players)) {
        return [];
    }

    return players
        .map((p) => rolloverPlayer(p, date))
        .filter(Boolean);

}

/** Current season + its end + the reward table, for the client. */
export function currentSeason(date = new Date()) {

    const id = seasonIdFor(date);

    if (!id) {
        return null;
    }

    return {
        seasonId: id,
        endsAt: seasonEndsAt(date),
        rewards: SEASON_REWARDS
    };

}
