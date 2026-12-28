// ============================================================
// INVITE REWARD (Step460O, cycle28 batch O, Sir 2026-12-29)
// ============================================================
//
// The special reward for signing up with an invite code,
// admin-configured with a season/time window:
//
//   type       BONUS (bonus_balance units, NEVER
//              withdrawable - 081) | COINS (Coins, never
//              USDT) | SKIN (cue skin grant) | AVATAR
//              (user_avatars row) | FRAME (season frame
//              row, 073 - listed/equippable in Seasons
//              "YOUR FRAMES")
//   recipient  INVITEE (default) | INVITER | BOTH
//   window     startsAt <= signup < endsAt, seasonId stamp.
//              Outside the window (incl. expired) NO reward;
//              attribution + auto-friend still happen.
//
// Demo / money OFF: nothing here credits cash, available_
// balance or total_winnings, and no type can be withdrawn
// or converted. The config lives in platform_settings
// ('invite_reward_config', migration 085); no row or a
// malformed row = disabled, exactly the pre-460O behaviour.
// Every admin write appends platform_settings_audit
// (who/when/old/new); every grant is an invite_reward_
// grants row, UNIQUE(referred, role), so a retried signup
// hook can never pay twice.
//
// Anti-abuse basics: self-invite never reaches here
// (AffiliateService refuses + flags it, and this service
// re-checks), duplicate attribution grants nothing (the
// claim row conflicts), and a same-device cluster flag
// withholds the reward (same browser farming its own
// invite). Same-IP alone does NOT withhold - shared wifi
// is normal; the flag still stands for admin review.

import BonusWalletService from "./BonusWalletService.js";
import CoinsService from "./CoinsService.js";
import {
    findCueSkin, isFreeSkin
} from "../config/cueSkins.js";
import { avatarEntry } from "../../shared/avatars/avatarCatalogue.js";

export const INVITE_REWARD_KEY = "invite_reward_config";
export const INVITE_REWARD_TYPES = Object.freeze([
    "BONUS", "COINS", "SKIN", "AVATAR", "FRAME"
]);
export const INVITE_REWARD_RECIPIENTS = Object.freeze([
    "INVITEE", "INVITER", "BOTH"
]);
export const INVITE_FRAME_IDS = Object.freeze([
    "frame-bronze", "frame-silver",
    "frame-gold", "frame-diamond"
]);
/** Caps: a demo reward, never a bankroll. */
export const INVITE_BONUS_MAX_UNITS = 5_000_000; // 5 demo USDT
export const INVITE_COINS_MAX = 100_000;
const WINDOW_MAX_MS = 366 * 86_400_000;
const SEASON_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const DEFAULT_INVITE_REWARD = Object.freeze({
    enabled: false,
    type: null,
    amount: null,
    itemId: null,
    recipient: "INVITEE",
    seasonId: null,
    startsAt: null,
    endsAt: null
});

const bad = (detail) => ({
    ok: false, error: "INVALID_INVITE_REWARD", detail
});

/** Display name for an item reward, or null. Pure. */
export function inviteRewardItemName(type, itemId) {
    if (type === "SKIN") {
        const skin = findCueSkin(itemId);
        return skin ? skin.name : null;
    }
    if (type === "AVATAR") {
        const entry = avatarEntry(itemId);
        return entry ? entry.name : null;
    }
    if (type === "FRAME" && INVITE_FRAME_IDS.includes(itemId)) {
        const tier = itemId.slice("frame-".length);
        return tier[0].toUpperCase() + tier.slice(1) + " frame";
    }
    return null;
}

function parseInstant(value) {
    if (typeof value !== "string" || value.trim() === "") {
        return null;
    }
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
}

/**
 * Validate + normalise an admin-supplied config. `null` (or
 * {enabled:false} alone) is the disabled state. An enabled
 * config must name a real type, a capped amount or a real
 * catalogue item, and a sane start/end window.
 */
export function validateInviteRewardConfig(value) {
    if (value === null || value === undefined) {
        return { ok: true, value: { ...DEFAULT_INVITE_REWARD } };
    }
    if (typeof value !== "object" || Array.isArray(value)) {
        return bad("invite reward config must be an object or null.");
    }
    const enabled = value.enabled === true;
    const recipient = value.recipient ?? "INVITEE";
    if (!INVITE_REWARD_RECIPIENTS.includes(recipient)) {
        return bad("recipient must be INVITEE, INVITER or BOTH.");
    }
    if (!enabled) {
        // Disabled may carry the last draft fields; keep only
        // well-shaped ones so re-enabling shows the draft.
        const draft = validateInviteRewardConfig(
            { ...value, enabled: true });
        return {
            ok: true,
            value: draft.ok
                ? { ...draft.value, enabled: false }
                : { ...DEFAULT_INVITE_REWARD, recipient }
        };
    }
    const type = value.type;
    if (!INVITE_REWARD_TYPES.includes(type)) {
        return bad(
            "type must be BONUS, COINS, SKIN, AVATAR or FRAME.");
    }
    let amount = null;
    let itemId = null;
    if (type === "BONUS" || type === "COINS") {
        amount = value.amount;
        const cap = type === "BONUS"
            ? INVITE_BONUS_MAX_UNITS : INVITE_COINS_MAX;
        if (!Number.isSafeInteger(amount) ||
                amount < 1 || amount > cap) {
            return bad(
                `amount must be an integer 1-${cap} for ${type}` +
                (type === "BONUS"
                    ? " (bonus minor units, non-withdrawable)."
                    : " (Coins)."));
        }
    } else {
        itemId = value.itemId;
        if (typeof itemId !== "string" || itemId.trim() === "") {
            return bad(`itemId is required for ${type}.`);
        }
        itemId = itemId.trim();
        if (type === "SKIN") {
            const skin = findCueSkin(itemId);
            if (!skin || isFreeSkin(skin)) {
                return bad(
                    "itemId must be a cue skin players do not " +
                    "already have free.");
            }
        } else if (type === "AVATAR") {
            const entry = avatarEntry(itemId);
            if (!entry || entry.tier === "default") {
                return bad(
                    "itemId must be a non-default avatar " +
                    "(defaults are already everyone's).");
            }
        } else if (!INVITE_FRAME_IDS.includes(itemId)) {
            return bad(
                "itemId must be frame-bronze, frame-silver, " +
                "frame-gold or frame-diamond.");
        }
    }
    const startMs = parseInstant(value.startsAt);
    const endMs = parseInstant(value.endsAt);
    if (startMs === null || endMs === null) {
        return bad("startsAt and endsAt must be ISO date-times.");
    }
    if (endMs <= startMs) {
        return bad("endsAt must be after startsAt.");
    }
    if (endMs - startMs > WINDOW_MAX_MS) {
        return bad("the reward window may span at most 366 days.");
    }
    let seasonId = value.seasonId ?? null;
    if (seasonId !== null &&
            (typeof seasonId !== "string" ||
             !SEASON_PATTERN.test(seasonId))) {
        return bad("seasonId must look like 2026-12.");
    }
    if (!seasonId) {
        const d = new Date(startMs);
        seasonId = `${d.getUTCFullYear()}-` +
            String(d.getUTCMonth() + 1).padStart(2, "0");
    }
    return {
        ok: true,
        value: {
            enabled: true,
            type,
            amount,
            itemId,
            recipient,
            seasonId,
            startsAt: new Date(startMs).toISOString(),
            endsAt: new Date(endMs).toISOString()
        }
    };
}

/** Is the window open at `nowMs`? Pure. */
export function inviteRewardActive(config, nowMs = Date.now()) {
    if (!config || config.enabled !== true) return false;
    const start = parseInstant(config.startsAt);
    const end = parseInstant(config.endsAt);
    return start !== null && end !== null &&
        nowMs >= start && nowMs < end;
}

/**
 * What players may see of the offer (login + invite page):
 * the reward and its window, honestly labelled demo /
 * non-withdrawable. No admin fields, no counts.
 */
export function publicInviteOffer(config, nowMs = Date.now()) {
    const cfg = config || DEFAULT_INVITE_REWARD;
    return {
        enabled: cfg.enabled === true,
        active: inviteRewardActive(cfg, nowMs),
        type: cfg.type || null,
        amount: cfg.amount ?? null,
        itemId: cfg.itemId || null,
        itemName: inviteRewardItemName(cfg.type, cfg.itemId),
        recipient: cfg.recipient || "INVITEE",
        seasonId: cfg.seasonId || null,
        startsAt: cfg.startsAt || null,
        endsAt: cfg.endsAt || null,
        demo: true,
        withdrawable: false
    };
}

async function tableExists(db, name) {
    const { rows } = await db.query(
        "SELECT to_regclass($1) AS t", [`public.${name}`]);
    return Boolean(rows[0] && rows[0].t);
}

export default class InviteRewardService {

    /** Effective config; missing/malformed = disabled. */
    static async getConfig(db) {
        if (!(await tableExists(db, "platform_settings"))) {
            return { ...DEFAULT_INVITE_REWARD };
        }
        const { rows } = await db.query(
            "SELECT value FROM platform_settings WHERE key = $1",
            [INVITE_REWARD_KEY]);
        if (!rows.length) {
            return { ...DEFAULT_INVITE_REWARD };
        }
        const v = validateInviteRewardConfig(rows[0].value);
        return v.ok ? v.value : { ...DEFAULT_INVITE_REWARD };
    }

    /**
     * Admin write: validated, upserted and audited in one
     * transaction (pool) - who/when/old/new. A value equal
     * to the current effective config writes no audit row.
     */
    static async setConfig(db, value, changedBy) {
        if (!UUID_SHAPE.test(String(changedBy || ""))) {
            return {
                ok: false, error: "INVALID_ADMIN_ID",
                detail: "changedBy must be the admin's user id."
            };
        }
        const v = validateInviteRewardConfig(value);
        if (!v.ok) return v;
        const client = typeof db.connect === "function"
            ? await db.connect() : null;
        const tx = client || db;
        try {
            if (client) await tx.query("BEGIN");
            const old = await InviteRewardService.getConfig(tx);
            const changed =
                JSON.stringify(old) !== JSON.stringify(v.value);
            if (changed) {
                await tx.query(
                    `INSERT INTO platform_settings
                         (key, value, updated_by, updated_at)
                     VALUES ($1, $2::jsonb, $3, now())
                     ON CONFLICT (key) DO UPDATE
                         SET value = EXCLUDED.value,
                             updated_by = EXCLUDED.updated_by,
                             updated_at = now()`,
                    [INVITE_REWARD_KEY,
                        JSON.stringify(v.value), changedBy]);
                await tx.query(
                    `INSERT INTO platform_settings_audit
                         (key, old_value, new_value, changed_by)
                     VALUES ($1, $2::jsonb, $3::jsonb, $4)`,
                    [INVITE_REWARD_KEY, JSON.stringify(old),
                        JSON.stringify(v.value), changedBy]);
            }
            if (client) await tx.query("COMMIT");
            return { ok: true, config: v.value, changed };
        } catch (error) {
            if (client) {
                await tx.query("ROLLBACK").catch(() => {});
            }
            throw error;
        } finally {
            if (client) client.release();
        }
    }

    /** Config-change audit, newest first (admin). */
    static async listAudit(db, limit = 50) {
        if (!(await tableExists(db, "platform_settings_audit"))) {
            return [];
        }
        const capped = Math.min(200, Math.max(1,
            Number.parseInt(limit, 10) || 50));
        const { rows } = await db.query(
            `SELECT old_value, new_value, changed_by, created_at
               FROM platform_settings_audit
              WHERE key = $1
              ORDER BY created_at DESC LIMIT $2`,
            [INVITE_REWARD_KEY, capped]);
        return rows.map((row) => ({
            oldValue: row.old_value,
            newValue: row.new_value,
            changedBy: row.changed_by,
            createdAt: row.created_at
        }));
    }

    /** Recent grants with names (admin audit view). */
    static async listGrants(db, limit = 50) {
        if (!(await tableExists(db, "invite_reward_grants"))) {
            return [];
        }
        const capped = Math.min(200, Math.max(1,
            Number.parseInt(limit, 10) || 50));
        const { rows } = await db.query(
            `SELECT g.recipient_role, g.reward_type, g.amount,
                    g.item_id, g.season_id, g.status,
                    g.created_at,
                    ru.username AS recipient_name,
                    iu.username AS inviter_name,
                    nu.username AS invitee_name
               FROM invite_reward_grants g
               JOIN users ru ON ru.id = g.recipient_user_id
               JOIN users iu ON iu.id = g.referrer_user_id
               JOIN users nu ON nu.id = g.referred_user_id
              ORDER BY g.created_at DESC LIMIT $1`,
            [capped]);
        return rows.map((row) => ({
            recipientRole: row.recipient_role,
            type: row.reward_type,
            amount: row.amount === null
                ? null : Number(row.amount),
            itemId: row.item_id,
            itemName: inviteRewardItemName(
                row.reward_type, row.item_id),
            seasonId: row.season_id,
            status: row.status,
            createdAt: row.created_at,
            recipientName: row.recipient_name,
            inviterName: row.inviter_name,
            inviteeName: row.invitee_name
        }));
    }

    /** My latest received invite reward, or null. */
    static async myReward(db, userId) {
        if (!(await tableExists(db, "invite_reward_grants"))) {
            return null;
        }
        const { rows } = await db.query(
            `SELECT recipient_role, reward_type, amount,
                    item_id, season_id, status, created_at
               FROM invite_reward_grants
              WHERE recipient_user_id = $1
              ORDER BY created_at DESC LIMIT 1`,
            [userId]);
        if (!rows.length) return null;
        const row = rows[0];
        return {
            recipientRole: row.recipient_role,
            type: row.reward_type,
            amount: row.amount === null
                ? null : Number(row.amount),
            itemId: row.item_id,
            itemName: inviteRewardItemName(
                row.reward_type, row.item_id),
            seasonId: row.season_id,
            status: row.status,
            grantedAt: row.created_at,
            demo: true,
            withdrawable: false
        };
    }

    /**
     * Grant the configured reward for one attributed signup.
     * Called AFTER account + wallet creation (bonus needs a
     * wallet row). Never grants outside the window, never
     * twice per referred account per role, never to a
     * same-device cluster. THROWS only on database faults -
     * signup callers use the guarded wrapper.
     */
    static async grantForSignup(db, {
        referrerUserId,
        referredUserId,
        flags = [],
        now = Date.now(),
        config = null,
        bonusService = BonusWalletService,
        coinsService = CoinsService
    } = {}) {
        if (!referrerUserId || !referredUserId) {
            return { granted: false, reason: "NO_ATTRIBUTION",
                rewards: [] };
        }
        if (referrerUserId === referredUserId) {
            return { granted: false, reason: "SELF_REFERRAL",
                rewards: [] };
        }
        if (Array.isArray(flags) &&
                flags.includes("same_device")) {
            return { granted: false, reason: "CLUSTER_FLAG",
                rewards: [] };
        }
        const cfg = config ||
            await InviteRewardService.getConfig(db);
        if (!cfg.enabled) {
            return { granted: false, reason: "DISABLED",
                rewards: [] };
        }
        if (!inviteRewardActive(cfg, now)) {
            return { granted: false, reason: "OUTSIDE_WINDOW",
                rewards: [] };
        }
        if (!(await tableExists(db, "invite_reward_grants"))) {
            return { granted: false, reason: "NOT_MIGRATED",
                rewards: [] };
        }
        const roles = cfg.recipient === "BOTH"
            ? ["INVITEE", "INVITER"]
            : [cfg.recipient];
        const rewards = [];
        const errors = [];
        for (const role of roles) {
            const recipientUserId = role === "INVITER"
                ? referrerUserId : referredUserId;
            // The claim row first: UNIQUE(referred, role) is
            // what makes a retry grant nothing twice.
            const claim = await db.query(
                `INSERT INTO invite_reward_grants (
                     referred_user_id, referrer_user_id,
                     recipient_user_id, recipient_role,
                     reward_type, amount, item_id, season_id
                 ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
                 ON CONFLICT (referred_user_id, recipient_role)
                     DO NOTHING
                 RETURNING id`,
                [referredUserId, referrerUserId,
                    recipientUserId, role, cfg.type,
                    cfg.amount, cfg.itemId, cfg.seasonId]);
            if (!claim.rows.length) {
                continue; // already granted for this signup
            }
            const claimId = claim.rows[0].id;
            try {
                const status = await InviteRewardService._apply(
                    db, cfg, {
                        recipientUserId, role,
                        referredUserId,
                        bonusService, coinsService
                    });
                if (status === "FRAME_SEASON_TAKEN") {
                    await db.query(
                        "DELETE FROM invite_reward_grants " +
                        "WHERE id = $1", [claimId]);
                    errors.push({ role, error: status });
                    continue;
                }
                if (status !== "GRANTED") {
                    await db.query(
                        `UPDATE invite_reward_grants
                            SET status = $2 WHERE id = $1`,
                        [claimId, status]);
                }
                rewards.push({
                    role,
                    recipientUserId,
                    type: cfg.type,
                    amount: cfg.amount,
                    itemId: cfg.itemId,
                    itemName: inviteRewardItemName(
                        cfg.type, cfg.itemId),
                    seasonId: cfg.seasonId,
                    status,
                    demo: true,
                    withdrawable: false
                });
            } catch (error) {
                // Release the claim so a later retry can pay;
                // the signup itself never fails for this.
                await db.query(
                    "DELETE FROM invite_reward_grants " +
                    "WHERE id = $1", [claimId]).catch(() => {});
                errors.push({
                    role,
                    error: String(
                        (error && error.message) || error)
                });
            }
        }
        if (rewards.length) {
            return { granted: true, rewards, errors };
        }
        return {
            granted: false,
            reason: errors.length
                ? "GRANT_FAILED" : "ALREADY_GRANTED",
            rewards,
            errors
        };
    }

    /** Apply one reward; returns the grant status. */
    static async _apply(db, cfg, {
        recipientUserId, role, referredUserId,
        bonusService, coinsService
    }) {
        if (cfg.type === "BONUS") {
            await bonusService.grantBonus({
                userId: recipientUserId,
                amount: cfg.amount,
                reason: "Invite reward (demo bonus, " +
                    "non-withdrawable)",
                idempotencyKey:
                    `invite:${referredUserId}:${role}`
            }, db);
            return "GRANTED";
        }
        if (cfg.type === "COINS") {
            const r = await coinsService.earn(
                db, recipientUserId, cfg.amount, "INVITE",
                referredUserId);
            if (!r || !r.ok) {
                throw new Error(
                    `Coins earn refused: ${r && r.error}`);
            }
            return "GRANTED";
        }
        if (cfg.type === "SKIN") {
            const r = await db.query(
                `INSERT INTO cue_skin_grants
                     (user_id, skin_id, source)
                 VALUES ($1, $2, 'INVITE')
                 ON CONFLICT (user_id, skin_id) DO NOTHING
                 RETURNING skin_id`,
                [recipientUserId, cfg.itemId]);
            return r.rows.length ? "GRANTED" : "ALREADY_OWNED";
        }
        if (cfg.type === "AVATAR") {
            const r = await db.query(
                `INSERT INTO user_avatars
                     (user_id, avatar_id, source, season_id)
                 VALUES ($1, $2, 'INVITE', $3)
                 ON CONFLICT (user_id, avatar_id) DO NOTHING
                 RETURNING avatar_id`,
                [recipientUserId, cfg.itemId, cfg.seasonId]);
            return r.rows.length ? "GRANTED" : "ALREADY_OWNED";
        }
        // FRAME: user_season_frames is one frame per season.
        const r = await db.query(
            `INSERT INTO user_season_frames
                 (user_id, season_id, frame_id)
             VALUES ($1, $2, $3)
             ON CONFLICT (user_id, season_id) DO NOTHING
             RETURNING frame_id`,
            [recipientUserId, cfg.seasonId, cfg.itemId]);
        if (r.rows.length) return "GRANTED";
        const existing = await db.query(
            `SELECT frame_id FROM user_season_frames
              WHERE user_id = $1 AND season_id = $2`,
            [recipientUserId, cfg.seasonId]);
        return existing.rows.length &&
            existing.rows[0].frame_id === cfg.itemId
            ? "ALREADY_OWNED" : "FRAME_SEASON_TAKEN";
    }

    /** Failure-isolated wrapper for signup paths. */
    static async grantForSignupGuarded(db, options = {}) {
        try {
            return await InviteRewardService.grantForSignup(
                db, options);
        } catch (error) {
            console.error(
                "[invite-reward] grant failed - signup " +
                "stands: " + (error && error.message));
            return { granted: false, reason: "GRANT_FAILED",
                rewards: [] };
        }
    }

}
