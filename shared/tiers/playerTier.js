// ============================================================
// PLAYER LEVEL TIERS - Bronze..Titanium (co-founder decision
// #3, 2026-12-13; design: level-tiers-titanium-design.md)
// ============================================================
//
// A player matches real players within +/-5 levels, and
// Bronze NEVER matches Diamond or Titanium. Titanium sits
// above Diamond. The level cutoffs are Sir's to provide
// (decision #5): NO cutoff number exists in this file or
// anywhere in the shipped defaults. The config ships
// enabled:false with every cutoff null, and while it is
// disabled or incomplete every predicate below is a no-op
// that preserves today's behaviour exactly. Sir's numbers
// activate the feature through one audited admin PUT
// (PlatformConfigService / PUT /api/admin/config) - no code
// change, no deploy, no migration at that point.
//
// ---- TWO AXES, KEPT APART ----
// This PLAYER tier (from level) is not the STAKE band
// (Bronze 1-5 / Silver 6-20 / Gold 21-100 / Diamond 101+
// USDT, ChallengeRules TIERS) and not the rating badge
// ladder (RankManager, 8 bands incl. its own "diamond").
// Stake bands and the badge ladder are untouched; Titanium
// is not a stake band and not a badge unless Sir decides
// otherwise (design §5/§8). The only Titanium touchpoints
// stubbed here are the profile tier label
// (playerTierLabel, null while disabled) and the
// titaniumFeeFloor config slot, which must stay null until
// Sir sets a Titanium fee split and the fee-band code is
// widened to use it.
//
// Pure: config is passed in, nothing is read from a
// database, a file, or the environment. Level input is
// always the server-stored users.level, never a
// client-supplied level.

import { MIN_LEVEL, MAX_LEVEL }
    from "../../src/ranking/XpSystem.js";

export const PLAYER_TIER_ORDER = Object.freeze(
    ["BRONZE", "SILVER", "GOLD", "DIAMOND", "TITANIUM"]);

/** Tiers that need a Sir-supplied cutoff (Bronze is floor). */
export const CUTOFF_TIER_IDS = Object.freeze(
    ["SILVER", "GOLD", "DIAMOND", "TITANIUM"]);

/** Decision #3's decided window; still config so Sir can tune. */
export const DEFAULT_MATCH_LEVEL_WINDOW = 5;

/** Widest window an admin may set (same level .. whole game). */
export const MATCH_LEVEL_WINDOW_MAX = MAX_LEVEL;

export const DEFAULT_LEVEL_TIER_CONFIG = Object.freeze({
    enabled: false,
    matchLevelWindow: DEFAULT_MATCH_LEVEL_WINDOW,
    cutoffs: Object.freeze({
        SILVER: null, GOLD: null, DIAMOND: null, TITANIUM: null
    }),
    bronzeBlockedVs: Object.freeze(["DIAMOND", "TITANIUM"]),
    // §5 stub: a Titanium challenge fee band exists only if
    // Sir sets a fee floor. Null = no fee band (today).
    titaniumFeeFloor: null
});

export function cloneLevelTierConfig(config) {
    const v = validateLevelTierConfig(config);
    const c = v.ok ? v.value : DEFAULT_LEVEL_TIER_CONFIG;
    return {
        enabled: c.enabled,
        matchLevelWindow: c.matchLevelWindow,
        cutoffs: { ...c.cutoffs },
        bronzeBlockedVs: [...c.bronzeBlockedVs],
        titaniumFeeFloor: c.titaniumFeeFloor
    };
}

/**
 * Validate + normalise a level-tier config. Missing fields
 * resolve to the disabled defaults (so `{enabled:false}` is
 * a valid reset); partial cutoffs may be stored while
 * disabled, but enabled:true requires all four cutoffs,
 * integers, strictly increasing, each MIN_LEVEL+1..MAX_LEVEL
 * (bounds from XpSystem, not restated). An invalid config
 * is refused whole - callers write nothing.
 */
export function validateLevelTierConfig(value) {
    const bad = (detail) => ({
        ok: false, error: "INVALID_LEVEL_TIER_CONFIG", detail
    });
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        return bad("levelTierConfig must be an object.");
    }
    const enabled = value.enabled === undefined
        ? false : value.enabled;
    if (typeof enabled !== "boolean") {
        return bad("levelTierConfig.enabled must be a boolean.");
    }
    const matchLevelWindow = value.matchLevelWindow === undefined
        ? DEFAULT_MATCH_LEVEL_WINDOW : value.matchLevelWindow;
    if (!Number.isInteger(matchLevelWindow) ||
        matchLevelWindow < 0 ||
        matchLevelWindow > MATCH_LEVEL_WINDOW_MAX) {
        return bad(
            "levelTierConfig.matchLevelWindow must be an " +
            `integer 0-${MATCH_LEVEL_WINDOW_MAX}.`);
    }
    const rawCutoffs = value.cutoffs === undefined
        ? {} : value.cutoffs;
    if (!rawCutoffs || typeof rawCutoffs !== "object" ||
        Array.isArray(rawCutoffs)) {
        return bad("levelTierConfig.cutoffs must be an object.");
    }
    const cutoffs = {};
    let previous = null;
    for (const id of CUTOFF_TIER_IDS) {
        const cutoff = rawCutoffs[id] === undefined
            ? null : rawCutoffs[id];
        if (cutoff !== null &&
            (!Number.isInteger(cutoff) ||
             cutoff < MIN_LEVEL + 1 || cutoff > MAX_LEVEL)) {
            return bad(
                `levelTierConfig.cutoffs.${id} must be null or ` +
                `an integer ${MIN_LEVEL + 1}-${MAX_LEVEL}.`);
        }
        if (cutoff !== null && previous !== null &&
            cutoff <= previous) {
            return bad(
                "levelTierConfig.cutoffs must strictly " +
                "increase (SILVER < GOLD < DIAMOND < TITANIUM).");
        }
        if (cutoff !== null) previous = cutoff;
        cutoffs[id] = cutoff;
    }
    if (enabled && CUTOFF_TIER_IDS.some(
        (id) => cutoffs[id] === null)) {
        return bad(
            "levelTierConfig cannot be enabled until every " +
            "cutoff (SILVER, GOLD, DIAMOND, TITANIUM) is set.");
    }
    const bronzeBlockedVs = value.bronzeBlockedVs === undefined
        ? [...DEFAULT_LEVEL_TIER_CONFIG.bronzeBlockedVs]
        : value.bronzeBlockedVs;
    if (!Array.isArray(bronzeBlockedVs) ||
        bronzeBlockedVs.some((id) => !CUTOFF_TIER_IDS.includes(id)) ||
        new Set(bronzeBlockedVs).size !== bronzeBlockedVs.length) {
        return bad(
            "levelTierConfig.bronzeBlockedVs must be a list " +
            "of tier ids above BRONZE, without duplicates.");
    }
    const titaniumFeeFloor = value.titaniumFeeFloor === undefined
        ? null : value.titaniumFeeFloor;
    if (titaniumFeeFloor !== null) {
        // Stub, deliberately inert: accepting a number here
        // would silently do nothing (no fee band reads it),
        // which is worse than refusing until the band is built.
        return bad(
            "levelTierConfig.titaniumFeeFloor must stay null: " +
            "there is no Titanium fee band until Sir sets a " +
            "fee split and the band code is widened.");
    }
    return {
        ok: true,
        value: {
            enabled,
            matchLevelWindow,
            cutoffs,
            // Canonical tier order, whatever order was sent.
            bronzeBlockedVs: CUTOFF_TIER_IDS.filter(
                (id) => bronzeBlockedVs.includes(id)),
            titaniumFeeFloor: null
        }
    };
}

/**
 * True only when the feature may actually filter anyone:
 * valid, enabled, and every cutoff present. Anything else
 * (disabled, partial, malformed, missing) is "feature off"
 * and every predicate below preserves today's behaviour.
 */
export function isLevelTierConfigActive(config) {
    const v = validateLevelTierConfig(config);
    return v.ok && v.value.enabled &&
        CUTOFF_TIER_IDS.every((id) => v.value.cutoffs[id] !== null);
}

function validLevel(level) {
    return Number.isInteger(level) &&
        level >= MIN_LEVEL && level <= MAX_LEVEL;
}

/**
 * The player's tier, or null when the feature is off (or
 * the level is not a real level). Null means "no tier to
 * show / no filtering" - callers must never read it as
 * Bronze.
 */
export function tierForLevel(level, config) {
    if (!isLevelTierConfigActive(config) || !validLevel(level)) {
        return null;
    }
    const { cutoffs } = validateLevelTierConfig(config).value;
    let tier = "BRONZE";
    for (const id of CUTOFF_TIER_IDS) {
        if (level >= cutoffs[id]) tier = id;
    }
    return tier;
}

/**
 * Profile-label stub (design §5): the tier id to show beside
 * a player's level, or null while disabled so the profile
 * payload/UI is unchanged. Coexists with the RankManager
 * badge ladder; it does not replace or rename any badge.
 */
export function playerTierLabel(level, config) {
    return tierForLevel(level, config);
}

/** |A-B| within the window. Feature off -> always true. */
export function levelWindowAllows(levelA, levelB, config) {
    if (!isLevelTierConfigActive(config)) return true;
    if (!validLevel(levelA) || !validLevel(levelB)) return false;
    const { matchLevelWindow } =
        validateLevelTierConfig(config).value;
    return Math.abs(levelA - levelB) <= matchLevelWindow;
}

/** Bronze vs a blocked tier, either direction. Off -> false. */
export function tierPairBlocked(tierA, tierB, config) {
    if (!isLevelTierConfigActive(config)) return false;
    const { bronzeBlockedVs } =
        validateLevelTierConfig(config).value;
    return (tierA === "BRONZE" && bronzeBlockedVs.includes(tierB)) ||
        (tierB === "BRONZE" && bronzeBlockedVs.includes(tierA));
}

const levelOf = (player) =>
    (player && typeof player === "object" ? player.level : player);

/**
 * The single pairing predicate. Players are {level} objects
 * (or bare levels). Feature off -> true for everyone, which
 * is exactly today's matching. Feature on -> inside the
 * level window AND not a blocked Bronze pair. An unreadable
 * level fails closed while enabled.
 */
export function matchEligible(playerA, playerB, config) {
    return matchEligibility(playerA, playerB, config).ok;
}

/** matchEligible with the refusal reason + tiers for detail. */
export function matchEligibility(playerA, playerB, config) {
    const levelA = levelOf(playerA);
    const levelB = levelOf(playerB);
    const playerTier = tierForLevel(levelA, config);
    const opponentTier = tierForLevel(levelB, config);
    if (!isLevelTierConfigActive(config)) {
        return { ok: true, reason: null, playerTier, opponentTier };
    }
    if (tierPairBlocked(playerTier, opponentTier, config)) {
        return {
            ok: false, reason: "TIER_BLOCKED",
            playerTier, opponentTier
        };
    }
    if (!levelWindowAllows(levelA, levelB, config)) {
        return {
            ok: false, reason: "LEVEL_WINDOW",
            playerTier, opponentTier
        };
    }
    return { ok: true, reason: null, playerTier, opponentTier };
}

export default {
    PLAYER_TIER_ORDER,
    CUTOFF_TIER_IDS,
    DEFAULT_LEVEL_TIER_CONFIG,
    cloneLevelTierConfig,
    validateLevelTierConfig,
    isLevelTierConfigActive,
    tierForLevel,
    playerTierLabel,
    levelWindowAllows,
    tierPairBlocked,
    matchEligible,
    matchEligibility
};
