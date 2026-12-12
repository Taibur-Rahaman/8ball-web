// ============================================================
// THE CUE SHOP'S CATALOG (2026-12-08)
// ============================================================
//
// Every cue skin there is, and what each costs. The server is the
// only authority on both: the client is sent this list and never
// sends a price back.
//
// A skin is a look. Nothing in server/game reads this file, and no
// skin changes aim, power, spin or a rule.
//
// Prices are in the wallet's minor units (1 USDT = 1,000,000).
// The ids here must match the palettes the client can draw
// (src/game3d/ui/CueSkin.js, CUE_PALETTES); CueShopTest pins that.

import { UNITS_PER_USDT } from "./stakes.js";

export const DEFAULT_CUE_SKIN = "classic";

export const CUE_SKINS = Object.freeze([
    Object.freeze({ id: "classic", name: "Arena Classic", priceUnits: 0 }),
    Object.freeze({ id: "midnight", name: "Midnight", priceUnits: 1 * UNITS_PER_USDT }),
    Object.freeze({ id: "crimson", name: "Crimson", priceUnits: 1 * UNITS_PER_USDT }),
    Object.freeze({ id: "ocean", name: "Ocean", priceUnits: 1 * UNITS_PER_USDT }),
    Object.freeze({ id: "royal-gold", name: "Royal Gold", priceUnits: 3 * UNITS_PER_USDT }),
    Object.freeze({ id: "neon", name: "Neon Pulse", priceUnits: 3 * UNITS_PER_USDT }),

    // ---- EARNED, NEVER SOLD (2026-12-08) ----
    //
    // These three cannot be bought at any price. A player has one
    // only through a row in cue_skin_grants, written by
    // StreakService (days in a row) or LeagueService (a top-three
    // week). `earnedBy` is what makes them different from the free
    // cue: priceUnits is 0 because there is no price, NOT because
    // they are everyone's - so nothing may test priceUnits === 0 to
    // mean "free". Use isFreeSkin() / isEarnedSkin() below.
    Object.freeze({ id: "streak-7", name: "Seven Day", priceUnits: 0, earnedBy: "STREAK", needs: 7 }),
    Object.freeze({ id: "streak-30", name: "Thirty Day", priceUnits: 0, earnedBy: "STREAK", needs: 30 }),
    Object.freeze({ id: "league-medal", name: "League Medal", priceUnits: 0, earnedBy: "LEAGUE", needs: 3 })
]);

/** The cue everyone has: no price and nothing to earn. */
export function isFreeSkin(skin) {
    return Boolean(skin) && skin.priceUnits === 0 && !skin.earnedBy;
}

/** A cue that is granted, never sold. */
export function isEarnedSkin(skin) {
    return Boolean(skin) && typeof skin.earnedBy === "string";
}

/** The streak cues, shortest streak first. */
export const STREAK_SKINS = Object.freeze(
    CUE_SKINS.filter((skin) => skin.earnedBy === "STREAK")
        .sort((a, b) => a.needs - b.needs));

/** The cue a top-three league week earns. */
export const LEAGUE_SKIN = CUE_SKINS.find((skin) => skin.earnedBy === "LEAGUE");

/** @returns {{id: string, name: string, priceUnits: number}|null} */
export function findCueSkin(id) {

    if (typeof id !== "string") {
        return null;
    }

    return CUE_SKINS.find((skin) => skin.id === id) || null;

}
