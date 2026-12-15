// ============================================================
// PLATFORM CONFIG - admin-changeable fee + AI win target
// (co-founder decisions #6 and #8, 2026-12-13)
// ============================================================
//
// #6  Platform fee 10% at first, changeable later from the
//     admin panel. The value was PLATFORM_FEE_BPS = 1000
//     (shared/constants/PlatformFee.js), applied at settlement
//     by MatchSettlementService / TournamentService /
//     ChallengeService. This service makes it a persisted,
//     admin-only, audited setting; settlement reads it at
//     settlement time.
//
// #8  AI win-target cap 90% (the player still wins ~10% even
//     at extreme stakes), the percentage changeable from the
//     backend without a code deploy. The bands were hardcoded
//     in src/game3d/bots/hiddenPoint.js; they are now a
//     persisted setting the server-side bot assignment and
//     win-ratio controller read at fill time.
//
// ---- DEFAULTS ARE TODAY'S BEHAVIOUR, EXACTLY ----
//
// A missing table (migration 056 not applied yet), a missing
// row, or a malformed stored value all resolve to the
// defaults: fee 1000 bps and DEFAULT_AI_WIN_TARGET_BANDS.
// Nothing changes for any player until an admin writes a new
// value through the admin routes, and every write is audited
// (who / when / old / new) in platform_settings_audit.
//
// ---- THE WIN TARGET NEVER LEAVES THE SERVER ----
//
// Decision #9: AI is totally hidden, no win target is shown.
// The bands are consumed only by server/bots/botAssignment.js
// and the win-ratio controller inside botMatchmaking; the
// client payload (publicBotOpponent) is unchanged and carries
// no band, target, or cap. The only readers of the configured
// bands are this service, the bot fill, and the admin routes
// (PLATFORM_ADMIN only).
//
// ---- READS INSIDE A TRANSACTION ----
//
// Settlement reads the fee inside its own transaction, so the
// fee a pot is settled at is the fee committed at that
// moment. A failed query inside a Postgres transaction poisons
// it, so the read first asks to_regclass() whether the table
// exists - that query succeeds either way - and only then
// selects. Pre-056 databases therefore settle at the default
// instead of aborting.

// NOTE: no config/database.js import here, deliberately.
// server/bots/botMatchmaking.js imports this module and is
// itself imported by tests as a pure module (no database);
// building the shared pool at import time would bind it to
// whatever .env names. Every caller passes its db (pool or
// transaction client) explicitly.
import { PLATFORM_FEE_BPS } from "../../shared/constants/PlatformFee.js";
import {
    DEFAULT_AI_WIN_TARGET_BANDS
} from "../../src/game3d/bots/hiddenPoint.js";
import {
    validateVenueStrictness,
    DEFAULT_VENUE_STRICTNESS
} from "../../shared/venue/venueRules.js";

export { validateVenueStrictness };
// Level tiers (decisions #3/#5): cutoffs are Sir's, shipped
// disabled with null cutoffs; see shared/tiers/playerTier.js.
import {
    DEFAULT_LEVEL_TIER_CONFIG,
    cloneLevelTierConfig,
    validateLevelTierConfig
} from "../../shared/tiers/playerTier.js";

export { validateLevelTierConfig };
// Spectate broadcast delay (Wave 5): anti-ghosting delay for
// watched matches; shipped OFF (all zero). The validator and
// the per-session resolution live with the buffer that
// consumes them (server/net/spectateBroadcast.js).
import {
    DEFAULT_SPECTATE_BROADCAST_DELAY,
    validateSpectateBroadcastDelay
} from "../net/spectateBroadcast.js";

export { validateSpectateBroadcastDelay };

export const CONFIG_KEYS = Object.freeze({
    PLATFORM_FEE_BPS: "platform_fee_bps",
    AI_WIN_TARGET_BANDS: "ai_win_target_bands",
    LEVEL_TIER_CONFIG: "level_tier_config",
    // §5 venue strictness thresholds. Default null =
    // disabled = today's behaviour at every venue; see
    // shared/venue/venueRules.js. NOTE: migration 056's
    // CHECK constraints enumerate earlier keys only, so
    // storing this key needs a CHECK-widening migration at
    // merge time (deliberately not added here - Wave 3
    // ships the mechanism inert, and the read path is safe
    // before that migration: no row can exist yet, so the
    // null default stands).
    VENUE_STRICTNESS: "venue_strictness",
    // Wave 5 spectate broadcast delay. Default all-zero =
    // OFF = watchers live, exactly today. Migration 066
    // (following 064's pattern) admits
    // 'spectate_broadcast_delay' in both platform_settings
    // key CHECKs plus a value-shape CHECK (object, or JSON
    // null), seeding no row and no number; before 066 runs
    // no row can exist, so the OFF default stands.
    SPECTATE_BROADCAST_DELAY: "spectate_broadcast_delay"
});

/** Sane fee range: 0% (free) to 50%. Decided value: 1000. */
export const FEE_BPS_MIN = 0;
export const FEE_BPS_MAX = 5000;

export const WIN_TARGET_BAND_IDS = Object.freeze(
    ["PRACTICE", "BRONZE", "SILVER", "GOLD", "DIAMOND"]);

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const DEFAULT_PLATFORM_CONFIG = Object.freeze({
    platformFeeBps: PLATFORM_FEE_BPS,
    aiWinTargetBands: DEFAULT_AI_WIN_TARGET_BANDS,
    levelTierConfig: DEFAULT_LEVEL_TIER_CONFIG,
    venueStrictness: DEFAULT_VENUE_STRICTNESS,
    spectateBroadcastDelay: DEFAULT_SPECTATE_BROADCAST_DELAY
});

// ---- validation (pure; the admin routes and the DB CHECKs
// ---- enforce the same bounds a second time) ----

export function validatePlatformFeeBps(value) {
    if (!Number.isInteger(value) ||
        value < FEE_BPS_MIN || value > FEE_BPS_MAX) {
        return {
            ok: false,
            error: "INVALID_PLATFORM_FEE_BPS",
            detail: `platformFeeBps must be an integer ` +
                `${FEE_BPS_MIN}-${FEE_BPS_MAX} (basis points).`
        };
    }
    return { ok: true, value };
}

/**
 * A full set of win-target bands. Every band must be present
 * with 0 < min < max < 1, the player floor at extreme stakes
 * (DIAMOND.min, which IS the AI cap: AI win max = 1 - min)
 * must stay in (0, 1) with at least 1% left to the player, and
 * the bands must not invert: a higher stake never targets a
 * higher player win rate than a lower stake.
 */
export function validateAiWinTargetBands(value) {
    const bad = (detail) => ({
        ok: false, error: "INVALID_AI_WIN_TARGET_BANDS", detail
    });
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        return bad("aiWinTargetBands must be an object of bands.");
    }
    const bands = {};
    for (const id of WIN_TARGET_BAND_IDS) {
        const band = value[id];
        const min = Number(band?.min);
        const max = Number(band?.max);
        if (!band || typeof band !== "object" ||
            !Number.isFinite(min) || !Number.isFinite(max) ||
            min <= 0 || min >= max || max >= 1) {
            return bad(
                `${id} must be { min, max } with 0 < min < max < 1.`);
        }
        // Round to 4dp so stored values are exact decimals the
        // admin typed, never float noise.
        bands[id] = {
            min: Math.round(min * 10000) / 10000,
            max: Math.round(max * 10000) / 10000
        };
        if (bands[id].min <= 0 || bands[id].min >= bands[id].max) {
            return bad(`${id} collapses after rounding.`);
        }
    }
    if (bands.DIAMOND.min < 0.01) {
        return bad(
            "DIAMOND.min is the player floor at extreme stakes " +
            "(AI cap = 1 - min); it must stay at or above 0.01.");
    }
    for (let i = 1; i < WIN_TARGET_BAND_IDS.length; i += 1) {
        const lower = bands[WIN_TARGET_BAND_IDS[i - 1]];
        const higher = bands[WIN_TARGET_BAND_IDS[i]];
        if (higher.min > lower.min || higher.max > lower.max) {
            return bad(
                "Bands must not invert: a higher stake never " +
                "targets a higher player win rate.");
        }
    }
    return { ok: true, value: bands };
}

function cloneBands(bands) {
    return Object.fromEntries(
        WIN_TARGET_BAND_IDS.map((id) => [id, { ...bands[id] }]));
}

function sameValue(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
}

// ---- reads ----

async function settingsTableExists(db) {
    const { rows } = await db.query(
        `SELECT to_regclass('public.platform_settings') AS t`);
    return Boolean(rows[0]?.t);
}

/**
 * The effective config. `db` is a pool or a transaction
 * client; either way the read is safe pre-056 (defaults).
 * A stored value that fails validation is ignored in favour
 * of the default rather than trusted.
 */
export async function getPlatformConfig(db) {
    const config = {
        platformFeeBps: DEFAULT_PLATFORM_CONFIG.platformFeeBps,
        aiWinTargetBands: cloneBands(DEFAULT_AI_WIN_TARGET_BANDS),
        levelTierConfig: cloneLevelTierConfig(
            DEFAULT_LEVEL_TIER_CONFIG),
        venueStrictness: DEFAULT_VENUE_STRICTNESS,
        spectateBroadcastDelay:
            { ...DEFAULT_SPECTATE_BROADCAST_DELAY }
    };
    if (!(await settingsTableExists(db))) {
        return config;
    }
    const { rows } = await db.query(
        `SELECT key, value FROM platform_settings
          WHERE key = ANY($1::text[])`,
        [[CONFIG_KEYS.PLATFORM_FEE_BPS,
          CONFIG_KEYS.AI_WIN_TARGET_BANDS,
          CONFIG_KEYS.LEVEL_TIER_CONFIG,
          CONFIG_KEYS.VENUE_STRICTNESS,
          CONFIG_KEYS.SPECTATE_BROADCAST_DELAY]]);
    for (const row of rows) {
        if (row.key === CONFIG_KEYS.PLATFORM_FEE_BPS) {
            const v = validatePlatformFeeBps(row.value);
            if (v.ok) config.platformFeeBps = v.value;
        } else if (row.key === CONFIG_KEYS.AI_WIN_TARGET_BANDS) {
            const v = validateAiWinTargetBands(row.value);
            if (v.ok) config.aiWinTargetBands = v.value;
        } else if (row.key === CONFIG_KEYS.VENUE_STRICTNESS) {
            // A malformed stored value resolves to disabled,
            // never to a guessed strictness.
            const v = validateVenueStrictness(row.value);
            if (v.ok) config.venueStrictness = v.value;
        } else if (row.key ===
            CONFIG_KEYS.SPECTATE_BROADCAST_DELAY) {
            // A malformed stored value resolves to OFF,
            // never to a guessed delay.
            const v = validateSpectateBroadcastDelay(row.value);
            if (v.ok) config.spectateBroadcastDelay = v.value;
        } else if (row.key === CONFIG_KEYS.LEVEL_TIER_CONFIG) {
            // Malformed stored value -> disabled defaults,
            // never a guessed cutoff.
            const v = validateLevelTierConfig(row.value);
            if (v.ok) config.levelTierConfig = v.value;
        }
    }
    return config;
}

/** The fee settlement must use right now (bps). */
export async function readPlatformFeeBps(db) {
    return (await getPlatformConfig(db)).platformFeeBps;
}

/** The level-tier config matching must use right now. */
export async function readLevelTierConfig(db) {
    return (await getPlatformConfig(db)).levelTierConfig;
}

/** The win-target bands bot assignment must use right now. */
export async function readAiWinTargetBands(db) {
    return (await getPlatformConfig(db)).aiWinTargetBands;
}

/**
 * The venue-strictness thresholds right now, or null while
 * disabled (the shipped state). Unlike the win-target
 * bands this value is NOT secret: the venue cards must
 * advertise the rules before entry, so it may be served to
 * clients once Sir / the client activate it.
 */
export async function readVenueStrictness(db) {
    return (await getPlatformConfig(db)).venueStrictness;
}

/**
 * The spectate broadcast delay right now: { seconds,
 * practiceSeconds, friendlySeconds }, all zero while OFF
 * (the shipped state). Not secret - spectate:joined states
 * the delay a watcher is under - but the full config is
 * only ever served through the admin routes.
 */
export async function readSpectateBroadcastDelay(db) {
    return (await getPlatformConfig(db)).spectateBroadcastDelay;
}

// ---- writes (admin only - the routes enforce the gate;
// ---- this service enforces validation + audit) ----

/**
 * Apply a partial config change atomically: every supplied
 * key is validated BEFORE anything is written, each actual
 * change upserts its row and appends an audit row (who /
 * when / old / new) in the same transaction. A key set to
 * its current effective value is not a change and writes no
 * audit row.
 *
 * @param {object} db pool (a client with .connect)
 * @param {object} change { platformFeeBps?, aiWinTargetBands?,
 *   levelTierConfig?, venueStrictness?,
 *   spectateBroadcastDelay? }
 *   (venueStrictness: null disables strictness;
 *   spectateBroadcastDelay: null turns the delay OFF)
 * @param {string} changedBy admin user id (uuid)
 * @returns {Promise<{ok:true, config, changed:string[]} |
 *                    {ok:false, error, detail}>}
 */
export async function updatePlatformConfig(
    db, change, changedBy) {
    if (!UUID_SHAPE.test(String(changedBy || ""))) {
        return {
            ok: false,
            error: "INVALID_ADMIN_ID",
            detail: "changedBy must be the admin's user id."
        };
    }
    const updates = [];
    if (change && Object.hasOwn(change, "platformFeeBps")) {
        const v = validatePlatformFeeBps(change.platformFeeBps);
        if (!v.ok) return v;
        updates.push({
            key: CONFIG_KEYS.PLATFORM_FEE_BPS,
            field: "platformFeeBps",
            value: v.value
        });
    }
    if (change && Object.hasOwn(change, "aiWinTargetBands")) {
        const v = validateAiWinTargetBands(change.aiWinTargetBands);
        if (!v.ok) return v;
        updates.push({
            key: CONFIG_KEYS.AI_WIN_TARGET_BANDS,
            field: "aiWinTargetBands",
            value: v.value
        });
    }
    if (change && Object.hasOwn(change, "levelTierConfig")) {
        const v = validateLevelTierConfig(change.levelTierConfig);
        if (!v.ok) return v;
        updates.push({
            key: CONFIG_KEYS.LEVEL_TIER_CONFIG,
            field: "levelTierConfig",
            value: v.value
        });
    }
    if (change && Object.hasOwn(change, "venueStrictness")) {
        const v = validateVenueStrictness(change.venueStrictness);
        if (!v.ok) return v;
        updates.push({
            key: CONFIG_KEYS.VENUE_STRICTNESS,
            field: "venueStrictness",
            value: v.value
        });
    }
    if (change && Object.hasOwn(change, "spectateBroadcastDelay")) {
        const v = validateSpectateBroadcastDelay(
            change.spectateBroadcastDelay);
        if (!v.ok) return v;
        updates.push({
            key: CONFIG_KEYS.SPECTATE_BROADCAST_DELAY,
            field: "spectateBroadcastDelay",
            value: v.value
        });
    }
    if (updates.length === 0) {
        return {
            ok: false,
            error: "EMPTY_CONFIG_CHANGE",
            detail: "Supply platformFeeBps, aiWinTargetBands, " +
                "levelTierConfig, venueStrictness and/or " +
                "spectateBroadcastDelay."
        };
    }

    const client = await db.connect();
    try {
        await client.query("BEGIN");
        const current = await getPlatformConfig(client);
        const changed = [];
        for (const update of updates) {
            const oldValue = current[update.field];
            if (sameValue(oldValue, update.value)) continue;
            await client.query(
                `INSERT INTO platform_settings
                     (key, value, updated_by, updated_at)
                 VALUES ($1, $2::jsonb, $3, now())
                 ON CONFLICT (key) DO UPDATE
                     SET value = EXCLUDED.value,
                         updated_by = EXCLUDED.updated_by,
                         updated_at = now()`,
                [update.key, JSON.stringify(update.value), changedBy]);
            await client.query(
                `INSERT INTO platform_settings_audit
                     (key, old_value, new_value, changed_by)
                 VALUES ($1, $2::jsonb, $3::jsonb, $4)`,
                [update.key, JSON.stringify(oldValue),
                 JSON.stringify(update.value), changedBy]);
            current[update.field] = update.value;
            changed.push(update.field);
        }
        await client.query("COMMIT");
        return { ok: true, config: current, changed };
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        client.release();
    }
}

/** Recent audit rows, newest first (admin read). */
export async function listPlatformConfigAudit(db, limit = 50) {
    if (!(await settingsTableExists(db))) return [];
    const capped = Math.min(200, Math.max(1,
        Number.parseInt(limit, 10) || 50));
    const { rows } = await db.query(
        `SELECT a.id, a.key, a.old_value, a.new_value,
                a.changed_by, u.username AS changed_by_username,
                a.created_at
           FROM platform_settings_audit a
           LEFT JOIN users u ON u.id = a.changed_by
          ORDER BY a.created_at DESC, a.id DESC
          LIMIT $1`,
        [capped]);
    return rows.map((r) => ({
        id: r.id,
        key: r.key,
        oldValue: r.old_value,
        newValue: r.new_value,
        changedBy: r.changed_by,
        changedByUsername: r.changed_by_username || null,
        createdAt: r.created_at
    }));
}

export default {
    CONFIG_KEYS,
    DEFAULT_PLATFORM_CONFIG,
    validatePlatformFeeBps,
    validateAiWinTargetBands,
    validateVenueStrictness,
    validateLevelTierConfig,
    validateSpectateBroadcastDelay,
    getPlatformConfig,
    readPlatformFeeBps,
    readAiWinTargetBands,
    readVenueStrictness,
    readLevelTierConfig,
    readSpectateBroadcastDelay,
    updatePlatformConfig,
    listPlatformConfigAudit
};
