// ============================================================
// INFLUENCER ("PARTNER") ACCOUNTS - DISABLED-FIRST
// (client changes 14 Dec §8, 2026-12-15, Wave 3)
// ============================================================
//
// Admin-marked partner accounts with a public badge, a
// separate promo ledger, and a bounded win-target override
// vs AI/bot fills only. The safeguards in plan §8 are the
// design; this file is where they are enforced:
//
//   1. DISABLED BY DEFAULT. No config rows are seeded
//      (migration 062), so the program resolves to OFF:
//      marking, grants, overrides, promo shop-spend,
//      promo stake/payout and boost all refuse
//      PROGRAM_DISABLED until an admin enables it - which
//      waits on Sir's cap + disclosure answers. The
//      kill-switch is the same flag flipped back off:
//      boost and every promo movement stop instantly.
//      Unmark / suspend / revoke stay available while
//      disabled: the safety direction is never gated.
//
//   2. PROMO MONEY NEVER MIXES WITH REAL MONEY. Promo
//      lives in promo_wallets / promo_transactions only.
//      Nothing here imports or calls WalletService, the
//      withdrawals service, or any payment rail. There is
//      no withdraw/convert/transfer function that works -
//      the three below exist to refuse, loudly (the Coins
//      pattern), and reserveWithdrawal additionally
//      refuses influencer accounts at the service layer,
//      so even a real USDT balance on a partner account
//      cannot be withdrawn while it is marked.
//
//   3. BOOST ONLY VS AI/BOT FILLS, NEVER VS A REAL PLAYER.
//      effectiveWinTarget() returns an override only for
//      opponentKind AI/BOT with every gate green (program
//      on, account marked, not suspended, cap set,
//      override within cap). routeForQueue() sends paid
//      partner queues to bot fills only; pairingAllowed()
//      refuses a paid partner-vs-real pairing. Paid
//      challenges/tournaments refuse partner entry in
//      ChallengeService / TournamentService via
//      assertPaidEntryAllowed() + the store row.
//
//   4. EVERYTHING IS AUDITED. Mark/unmark, override,
//      suspend/resume, grant/revoke and config changes
//      append influencer_audit rows (who/when/old/new/
//      reason; reason is REQUIRED for admin mutations).
//      Every partner match appends influencer_match_log
//      via recordInfluencerMatch(); the table itself
//      refuses to describe a boosted match vs a real
//      player. Partner accounts are excluded from the
//      public winnings board (RankingService) and promo
//      wins never increment users.total_winnings.
//
// ---- MATCHMAKING / SETTLEMENT WIRING (coordinator) ----
// MatchmakingService is the level agent's file this wave,
// so the routing hook lives here as a separate service.
// Precise wiring for the merge:
//   * join1v1(userId, entryFee>0): call
//     routeForQueue(pool, userId, { entryFeeUnits }) BEFORE
//     seating. BOT_FILL_ONLY means: do not seat this user
//     opposite a waiting real player and do not seat a
//     real player opposite them; fill with a bot (the
//     existing botMatchmaking path) or hold in a
//     partner-only queue. A real player in the same queue
//     gets a normal match - queues must not starve either
//     side. pairingAllowed() is the pairwise form.
//   * Bot assignment for a partner fill: call
//     effectiveWinTarget(pool, userId, { opponentKind:
//     "BOT" }); when it returns a band, pass it as the
//     win-target band for that fill (every stake band
//     replaced by the override band) instead of
//     readAiWinTargetBands(). Null = normal bands.
//   * Match start (partner vs bot, paid): stakePromo()
//     debits the house-funded promo stake; settlement
//     credits payoutPromoWin() on a win instead of any
//     wallet credit, then recordInfluencerMatch() logs
//     override/opponent/result/promo amounts in the same
//     transaction. Never call MatchSettlementService's
//     wallet payout for a partner seat.

import { PARTNER_BADGE_LABEL } from
    "../../shared/identity/partnerBadge.js";

export const INFLUENCER_ERROR = Object.freeze({
    PROGRAM_DISABLED: "PROGRAM_DISABLED",
    NOT_INFLUENCER: "NOT_INFLUENCER",
    ALREADY_INFLUENCER: "ALREADY_INFLUENCER",
    USER_NOT_FOUND: "USER_NOT_FOUND",
    INVALID_USER_ID: "INVALID_USER_ID",
    INVALID_ADMIN_ID: "INVALID_ADMIN_ID",
    REASON_REQUIRED: "REASON_REQUIRED",
    INVALID_AMOUNT: "INVALID_AMOUNT",
    INSUFFICIENT_PROMO: "INSUFFICIENT_PROMO",
    CAP_NOT_SET: "WIN_TARGET_CAP_NOT_SET",
    OVERRIDE_ABOVE_CAP: "OVERRIDE_ABOVE_CAP",
    INVALID_OVERRIDE: "INVALID_WIN_TARGET_OVERRIDE",
    INVALID_CONFIG: "INVALID_INFLUENCER_CONFIG",
    EMPTY_CONFIG_CHANGE: "EMPTY_CONFIG_CHANGE",
    ITEM_NOT_PROMO_ELIGIBLE: "ITEM_NOT_PROMO_ELIGIBLE",
    PARTNER_ACCOUNT: "PARTNER_ACCOUNT",
    BOOST_VS_REAL_REFUSED: "BOOST_VS_REAL_REFUSED",
    PROMO_NOT_WITHDRAWABLE: "PROMO_NOT_WITHDRAWABLE",
    PROMO_NOT_CONVERTIBLE: "PROMO_NOT_CONVERTIBLE",
    PROMO_NOT_TRANSFERABLE: "PROMO_NOT_TRANSFERABLE"
});

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const fail = (error, extra = {}) => ({ ok: false, error, ...extra });

const isUser = (id) => typeof id === "string" && UUID_SHAPE.test(id);

const isAmount = (n) => Number.isSafeInteger(n) && n > 0;

const hasReason = (reason) =>
    typeof reason === "string" && reason.trim().length >= 3;

/**
 * The disabled defaults. A missing settings table, a
 * missing row, or a malformed stored value all resolve
 * here - the program ships OFF with no cap and no promo
 * shop items until Sir answers and an admin writes config.
 */
export const DEFAULT_INFLUENCER_CONFIG = Object.freeze({
    programEnabled: false,
    winTargetCap: null,
    promoShopItems: Object.freeze([]),
    badgeLabel: PARTNER_BADGE_LABEL
});

const CONFIG_KEYS = Object.freeze({
    programEnabled: "program_enabled",
    winTargetCap: "win_target_cap",
    promoShopItems: "promo_shop_items",
    badgeLabel: "badge_label"
});

const SHOP_ITEM_PATTERN = /^(cue|board):[a-z0-9-]{1,48}$/;

// ---- validation (pure) ----

const round4 = (n) => Math.round(n * 10000) / 10000;

/**
 * A player win-target band {min, max}: 0 < min < max < 1,
 * and - when a cap is set - max at or below the cap. A
 * null cap means overrides cannot be set at all (Sir has
 * not answered); that is CAP_NOT_SET, not a silent pass.
 */
export function validateWinTargetBand(band, cap) {

    if (!band || typeof band !== "object" || Array.isArray(band)) {
        return fail(INFLUENCER_ERROR.INVALID_OVERRIDE, {
            detail: "override must be { min, max }."
        });
    }

    const min = Number(band.min);
    const max = Number(band.max);

    if (!Number.isFinite(min) || !Number.isFinite(max) ||
        min <= 0 || min >= max || max >= 1) {
        return fail(INFLUENCER_ERROR.INVALID_OVERRIDE, {
            detail: "override needs 0 < min < max < 1."
        });
    }

    const value = { min: round4(min), max: round4(max) };

    if (value.min <= 0 || value.min >= value.max) {
        return fail(INFLUENCER_ERROR.INVALID_OVERRIDE, {
            detail: "override collapses after rounding."
        });
    }

    if (cap === null || cap === undefined) {
        return fail(INFLUENCER_ERROR.CAP_NOT_SET, {
            detail: "No win-target cap is configured; " +
                "overrides stay disabled until Sir sets one."
        });
    }

    if (value.max > cap) {
        return fail(INFLUENCER_ERROR.OVERRIDE_ABOVE_CAP, {
            detail: `override max ${value.max} exceeds ` +
                `the configured cap ${cap}.`
        });
    }

    return { ok: true, value };

}

/** One config field, validated. Returns {ok, value}|fail. */
export function validateInfluencerConfigField(field, value) {

    const bad = (detail) =>
        fail(INFLUENCER_ERROR.INVALID_CONFIG, { detail });

    switch (field) {

        case "programEnabled":
            return typeof value === "boolean"
                ? { ok: true, value }
                : bad("programEnabled must be a boolean.");

        case "winTargetCap": {
            if (value === null) {
                return { ok: true, value: null };
            }
            const cap = Number(value);
            if (!Number.isFinite(cap) || cap <= 0 || cap >= 1) {
                return bad(
                    "winTargetCap must be null or a number " +
                    "in (0, 1) - the highest player win " +
                    "target an override may reach.");
            }
            return { ok: true, value: round4(cap) };
        }

        case "promoShopItems": {
            if (!Array.isArray(value) || value.length > 200 ||
                !value.every((item) =>
                    typeof item === "string" &&
                    SHOP_ITEM_PATTERN.test(item))) {
                return bad(
                    "promoShopItems must be item keys like " +
                    "\"cue:midnight\" or \"board:neon-reef\".");
            }
            return { ok: true, value: [...new Set(value)] };
        }

        case "badgeLabel": {
            if (typeof value !== "string" ||
                !value.trim() || value.trim().length > 24) {
                return bad(
                    "badgeLabel must be 1-24 characters.");
            }
            return { ok: true, value: value.trim() };
        }

        default:
            return bad(`Unknown config field ${field}.`);

    }

}

// ---- config reads/writes ----

async function settingsTableExists(db) {
    const { rows } = await db.query(
        "SELECT to_regclass('public.influencer_settings') AS t");
    return Boolean(rows[0]?.t);
}

/**
 * The effective config. Safe pre-062 (disabled defaults);
 * a stored value that fails validation is ignored in
 * favour of the default rather than trusted.
 */
export async function getInfluencerConfig(db) {

    const config = {
        ...DEFAULT_INFLUENCER_CONFIG,
        promoShopItems: []
    };

    if (!(await settingsTableExists(db))) {
        return config;
    }

    const { rows } = await db.query(
        `SELECT key, value FROM influencer_settings
          WHERE key = ANY($1::text[])`,
        [Object.values(CONFIG_KEYS)]);

    const fieldByKey = Object.fromEntries(
        Object.entries(CONFIG_KEYS).map(([f, k]) => [k, f]));

    for (const row of rows) {
        const field = fieldByKey[row.key];
        if (!field) continue;
        const checked =
            validateInfluencerConfigField(field, row.value);
        if (checked.ok) {
            config[field] = checked.value;
        }
    }

    return config;

}

async function writeAudit(client, {
    userId = null, actorId = null, action,
    oldValue = null, newValue = null, reason = null
}) {
    await client.query(
        `INSERT INTO influencer_audit
             (user_id, actor_id, action, old_value,
              new_value, reason)
         VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6)`,
        [userId, actorId, action,
            oldValue === null ? null : JSON.stringify(oldValue),
            newValue === null ? null : JSON.stringify(newValue),
            reason]);
}

/**
 * Apply a partial config change atomically, audited.
 * This is the activation step (and the kill-switch):
 * programEnabled true is what turns the program on, and
 * it is an admin action with a required reason - never a
 * deploy default.
 *
 * @param {object} db pool (a client with .connect)
 */
export async function updateInfluencerConfig(
    db, change, actorId, reason) {

    if (!isUser(actorId)) {
        return fail(INFLUENCER_ERROR.INVALID_ADMIN_ID);
    }
    if (!hasReason(reason)) {
        return fail(INFLUENCER_ERROR.REASON_REQUIRED);
    }

    const updates = [];
    for (const field of Object.keys(CONFIG_KEYS)) {
        if (change && Object.hasOwn(change, field)) {
            const checked = validateInfluencerConfigField(
                field, change[field]);
            if (!checked.ok) return checked;
            updates.push({ field, value: checked.value });
        }
    }
    if (updates.length === 0) {
        return fail(INFLUENCER_ERROR.EMPTY_CONFIG_CHANGE);
    }

    const client = await db.connect();
    try {
        await client.query("BEGIN");
        const current = await getInfluencerConfig(client);
        const changed = [];
        for (const { field, value } of updates) {
            if (JSON.stringify(current[field]) ===
                JSON.stringify(value)) {
                continue;
            }
            await client.query(
                `INSERT INTO influencer_settings
                     (key, value, updated_by, updated_at)
                 VALUES ($1, $2::jsonb, $3, now())
                 ON CONFLICT (key) DO UPDATE
                     SET value = EXCLUDED.value,
                         updated_by = EXCLUDED.updated_by,
                         updated_at = now()`,
                [CONFIG_KEYS[field], JSON.stringify(value),
                    actorId]);
            await writeAudit(client, {
                actorId,
                action: "CONFIG",
                oldValue: { [field]: current[field] },
                newValue: { [field]: value },
                reason: reason.trim()
            });
            current[field] = value;
            changed.push(field);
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

// ---- account type ----

/** 'player' | 'influencer' | null (no such user). */
export async function getAccountType(db, userId) {

    if (!isUser(userId)) {
        return null;
    }

    try {

        const { rows } = await db.query(
            "SELECT account_type FROM users WHERE id = $1",
            [userId]);

        return rows.length ? rows[0].account_type : null;

    } catch (error) {

        // Pre-062 database (column absent): nobody is marked,
        // which is the disabled state - matchmaking and the
        // paid-entry guards must not fail before the deploy
        // that applies 062.
        if (error && error.code === "42703") {
            return null;
        }

        throw error;

    }

}

export async function isInfluencer(db, userId) {
    return (await getAccountType(db, userId)) === "influencer";
}

/**
 * Paid-entry guard for challenges/tournaments (and any
 * future paid-vs-real surface): a partner account never
 * enters a paid contest against real players. Free entry
 * (fee 0) is allowed - no real money can move.
 */
export async function assertPaidEntryAllowed(
    db, userId, entryFeeUnits) {

    if (!(Number(entryFeeUnits) > 0)) {
        return { ok: true };
    }

    return (await isInfluencer(db, userId))
        ? fail(INFLUENCER_ERROR.PARTNER_ACCOUNT, {
            detail: "Partner accounts cannot enter paid " +
                "challenges or tournaments against real " +
                "players."
        })
        : { ok: true };

}

// ---- admin mutations ----

async function withAdminTx(db, actorId, reason, fn) {

    if (!isUser(actorId)) {
        return fail(INFLUENCER_ERROR.INVALID_ADMIN_ID);
    }
    if (!hasReason(reason)) {
        return fail(INFLUENCER_ERROR.REASON_REQUIRED);
    }

    const client = await db.connect();
    try {
        await client.query("BEGIN");
        const outcome = await fn(client);
        if (outcome && outcome.ok === false) {
            await client.query("ROLLBACK");
            return outcome;
        }
        await client.query("COMMIT");
        return outcome;
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        client.release();
    }

}

async function lockUser(client, userId) {
    const { rows } = await client.query(
        `SELECT id, username, account_type FROM users
          WHERE id = $1 FOR UPDATE`,
        [userId]);
    return rows[0] || null;
}

async function profileRow(client, userId) {
    const { rows } = await client.query(
        `SELECT user_id, win_target_override, boost_suspended,
                marked_by, marked_at
           FROM influencer_profiles WHERE user_id = $1`,
        [userId]);
    return rows[0] || null;
}

function shapeProfile(user, profile, balanceUnits) {
    return {
        userId: user.id,
        username: user.username || null,
        accountType: user.account_type,
        winTargetOverride: profile?.win_target_override || null,
        boostSuspended: Boolean(profile?.boost_suspended),
        markedBy: profile?.marked_by || null,
        markedAt: profile?.marked_at || null,
        promoBalanceUnits: Number(balanceUnits || 0)
    };
}

async function promoBalanceIn(client, userId) {
    const { rows } = await client.query(
        `SELECT balance_units FROM promo_wallets
          WHERE user_id = $1`,
        [userId]);
    return rows.length ? Number(rows[0].balance_units) : 0;
}

/**
 * Mark an account as a partner. Refused while the program
 * is disabled - shipping disabled means nobody gets marked
 * until Sir's answers land and an admin enables it.
 */
export async function markInfluencer(db, userId, actorId, reason) {

    if (!isUser(userId)) {
        return fail(INFLUENCER_ERROR.INVALID_USER_ID);
    }

    return withAdminTx(db, actorId, reason, async (client) => {

        const config = await getInfluencerConfig(client);
        if (!config.programEnabled) {
            return fail(INFLUENCER_ERROR.PROGRAM_DISABLED);
        }

        const user = await lockUser(client, userId);
        if (!user) return fail(INFLUENCER_ERROR.USER_NOT_FOUND);
        if (user.account_type === "influencer") {
            return fail(INFLUENCER_ERROR.ALREADY_INFLUENCER);
        }

        await client.query(
            `UPDATE users SET account_type = 'influencer',
                    updated_at = now()
              WHERE id = $1`,
            [userId]);

        // Fresh mark = fresh state: no override, boost not
        // suspended, promo wallet exists at zero. An old
        // profile row (previously unmarked) is reset, never
        // resurrected with its old override.
        await client.query(
            `INSERT INTO influencer_profiles
                 (user_id, win_target_override,
                  boost_suspended, marked_by, marked_at)
             VALUES ($1, NULL, false, $2, now())
             ON CONFLICT (user_id) DO UPDATE
                 SET win_target_override = NULL,
                     boost_suspended = false,
                     marked_by = EXCLUDED.marked_by,
                     marked_at = now(),
                     updated_at = now()`,
            [userId, actorId]);

        await client.query(
            `INSERT INTO promo_wallets (user_id)
             VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
            [userId]);

        await writeAudit(client, {
            userId, actorId, action: "MARK",
            oldValue: { accountType: user.account_type },
            newValue: { accountType: "influencer" },
            reason: reason.trim()
        });

        user.account_type = "influencer";
        return {
            ok: true,
            influencer: shapeProfile(
                user,
                await profileRow(client, userId),
                await promoBalanceIn(client, userId))
        };

    });

}

/**
 * Unmark: back to an ordinary player. Always allowed
 * (safety direction), clears the override and suspends
 * boost so nothing partner-shaped survives the unmark.
 * The promo balance is left in its ledger for accounting;
 * it becomes unspendable (shop debit requires a marked
 * account) and still cannot be withdrawn or converted.
 */
export async function unmarkInfluencer(db, userId, actorId, reason) {

    if (!isUser(userId)) {
        return fail(INFLUENCER_ERROR.INVALID_USER_ID);
    }

    return withAdminTx(db, actorId, reason, async (client) => {

        const user = await lockUser(client, userId);
        if (!user) return fail(INFLUENCER_ERROR.USER_NOT_FOUND);
        if (user.account_type !== "influencer") {
            return fail(INFLUENCER_ERROR.NOT_INFLUENCER);
        }

        const before = await profileRow(client, userId);

        await client.query(
            `UPDATE users SET account_type = 'player',
                    updated_at = now()
              WHERE id = $1`,
            [userId]);

        await client.query(
            `UPDATE influencer_profiles
                SET win_target_override = NULL,
                    boost_suspended = true,
                    updated_at = now()
              WHERE user_id = $1`,
            [userId]);

        await writeAudit(client, {
            userId, actorId, action: "UNMARK",
            oldValue: {
                accountType: "influencer",
                winTargetOverride:
                    before?.win_target_override || null
            },
            newValue: { accountType: "player" },
            reason: reason.trim()
        });

        user.account_type = "player";
        return {
            ok: true,
            influencer: shapeProfile(
                user,
                await profileRow(client, userId),
                await promoBalanceIn(client, userId))
        };

    });

}

/**
 * Set the per-account win-target override band. Requires
 * the program on AND a configured cap (null cap = Sir has
 * not answered = refused), and the band within the cap.
 */
export async function setWinTargetOverride(
    db, userId, band, actorId, reason) {

    if (!isUser(userId)) {
        return fail(INFLUENCER_ERROR.INVALID_USER_ID);
    }

    return withAdminTx(db, actorId, reason, async (client) => {

        const config = await getInfluencerConfig(client);
        if (!config.programEnabled) {
            return fail(INFLUENCER_ERROR.PROGRAM_DISABLED);
        }

        const checked =
            validateWinTargetBand(band, config.winTargetCap);
        if (!checked.ok) return checked;

        const user = await lockUser(client, userId);
        if (!user) return fail(INFLUENCER_ERROR.USER_NOT_FOUND);
        if (user.account_type !== "influencer") {
            return fail(INFLUENCER_ERROR.NOT_INFLUENCER);
        }

        const before = await profileRow(client, userId);

        await client.query(
            `UPDATE influencer_profiles
                SET win_target_override = $2::jsonb,
                    updated_at = now()
              WHERE user_id = $1`,
            [userId, JSON.stringify(checked.value)]);

        await writeAudit(client, {
            userId, actorId, action: "SET_OVERRIDE",
            oldValue: {
                winTargetOverride:
                    before?.win_target_override || null
            },
            newValue: { winTargetOverride: checked.value },
            reason: reason.trim()
        });

        return {
            ok: true,
            influencer: shapeProfile(
                user,
                await profileRow(client, userId),
                await promoBalanceIn(client, userId))
        };

    });

}

export async function clearWinTargetOverride(
    db, userId, actorId, reason) {

    if (!isUser(userId)) {
        return fail(INFLUENCER_ERROR.INVALID_USER_ID);
    }

    return withAdminTx(db, actorId, reason, async (client) => {

        const user = await lockUser(client, userId);
        if (!user) return fail(INFLUENCER_ERROR.USER_NOT_FOUND);
        if (user.account_type !== "influencer") {
            return fail(INFLUENCER_ERROR.NOT_INFLUENCER);
        }

        const before = await profileRow(client, userId);

        await client.query(
            `UPDATE influencer_profiles
                SET win_target_override = NULL,
                    updated_at = now()
              WHERE user_id = $1`,
            [userId]);

        await writeAudit(client, {
            userId, actorId, action: "CLEAR_OVERRIDE",
            oldValue: {
                winTargetOverride:
                    before?.win_target_override || null
            },
            newValue: { winTargetOverride: null },
            reason: reason.trim()
        });

        return {
            ok: true,
            influencer: shapeProfile(
                user,
                await profileRow(client, userId),
                await promoBalanceIn(client, userId))
        };

    });

}

/**
 * Per-account boost kill-switch. Suspending is always
 * allowed; resuming requires the program on.
 */
export async function setBoostSuspended(
    db, userId, suspended, actorId, reason) {

    if (!isUser(userId)) {
        return fail(INFLUENCER_ERROR.INVALID_USER_ID);
    }

    return withAdminTx(db, actorId, reason, async (client) => {

        if (!suspended) {
            const config = await getInfluencerConfig(client);
            if (!config.programEnabled) {
                return fail(INFLUENCER_ERROR.PROGRAM_DISABLED);
            }
        }

        const user = await lockUser(client, userId);
        if (!user) return fail(INFLUENCER_ERROR.USER_NOT_FOUND);
        if (user.account_type !== "influencer") {
            return fail(INFLUENCER_ERROR.NOT_INFLUENCER);
        }

        const before = await profileRow(client, userId);

        await client.query(
            `UPDATE influencer_profiles
                SET boost_suspended = $2, updated_at = now()
              WHERE user_id = $1`,
            [userId, Boolean(suspended)]);

        await writeAudit(client, {
            userId, actorId,
            action: suspended
                ? "SUSPEND_BOOST" : "RESUME_BOOST",
            oldValue: {
                boostSuspended:
                    Boolean(before?.boost_suspended)
            },
            newValue: { boostSuspended: Boolean(suspended) },
            reason: reason.trim()
        });

        return {
            ok: true,
            influencer: shapeProfile(
                user,
                await profileRow(client, userId),
                await promoBalanceIn(client, userId))
        };

    });

}

// ---- promo ledger ----

/**
 * One promo ledger movement inside the caller's
 * transaction. The promo wallet row is the lock; the
 * balance_after on the appended row is the ledger head.
 * Idempotent by (user, type, reference) when a reference
 * is given: a retried stake/payout/grant returns the
 * existing balance instead of moving money twice.
 */
async function movePromo(client, {
    userId, type, signedAmount, source,
    referenceId = null, reason = null, actorId = null
}) {

    await client.query(
        `INSERT INTO promo_wallets (user_id)
         VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
        [userId]);

    const { rows } = await client.query(
        `SELECT balance_units FROM promo_wallets
          WHERE user_id = $1 FOR UPDATE`,
        [userId]);

    const balance = Number(rows[0].balance_units);

    if (referenceId !== null) {
        const existing = await client.query(
            `SELECT id FROM promo_transactions
              WHERE user_id = $1 AND type = $2
                AND reference_id = $3
              LIMIT 1`,
            [userId, type, String(referenceId)]);
        if (existing.rows.length) {
            return {
                ok: true, duplicate: true,
                promoBalanceUnits: balance
            };
        }
    }

    const after = balance + signedAmount;

    if (after < 0) {
        return fail(INFLUENCER_ERROR.INSUFFICIENT_PROMO, {
            promoBalanceUnits: balance,
            shortfallUnits: -after
        });
    }

    await client.query(
        `UPDATE promo_wallets
            SET balance_units = $2, updated_at = now()
          WHERE user_id = $1`,
        [userId, after]);

    await client.query(
        `INSERT INTO promo_transactions
             (user_id, type, amount_units, balance_after,
              source, reference_id, reason, actor_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [userId, type, signedAmount, after, source,
            referenceId === null
                ? null : String(referenceId),
            reason, actorId]);

    return { ok: true, duplicate: false, promoBalanceUnits: after };

}

/** Current promo balance; 0 for an account with no wallet. */
export async function promoBalance(db, userId) {

    if (!isUser(userId)) {
        return fail(INFLUENCER_ERROR.INVALID_USER_ID);
    }

    return {
        ok: true,
        promoBalanceUnits: await promoBalanceIn(db, userId)
    };

}

/** Recent promo ledger rows, newest first. Read-only. */
export async function promoHistory(db, userId, limit = 50) {

    if (!isUser(userId)) {
        return fail(INFLUENCER_ERROR.INVALID_USER_ID);
    }

    const capped = Math.min(200, Math.max(1,
        Number.parseInt(limit, 10) || 50));

    const { rows } = await db.query(
        `SELECT type, amount_units, balance_after, source,
                reference_id, reason, actor_id, created_at
           FROM promo_transactions
          WHERE user_id = $1
          ORDER BY created_at DESC, id DESC
          LIMIT $2`,
        [userId, capped]);

    return {
        ok: true,
        entries: rows.map((r) => ({
            type: r.type,
            amountUnits: Number(r.amount_units),
            balanceAfterUnits: Number(r.balance_after),
            source: r.source,
            referenceId: r.reference_id,
            reason: r.reason,
            actorId: r.actor_id,
            createdAt: r.created_at
        }))
    };

}

/**
 * Admin promo grant / top-up. Reason required, audited,
 * program must be on, account must be marked. This is
 * the only way promo balance is created besides a promo
 * match win - there is no deposit or purchase path.
 */
export async function grantPromo(
    db, userId, amountUnits, actorId, reason) {

    if (!isUser(userId)) {
        return fail(INFLUENCER_ERROR.INVALID_USER_ID);
    }
    if (!isAmount(amountUnits)) {
        return fail(INFLUENCER_ERROR.INVALID_AMOUNT);
    }

    return withAdminTx(db, actorId, reason, async (client) => {

        const config = await getInfluencerConfig(client);
        if (!config.programEnabled) {
            return fail(INFLUENCER_ERROR.PROGRAM_DISABLED);
        }

        const user = await lockUser(client, userId);
        if (!user) return fail(INFLUENCER_ERROR.USER_NOT_FOUND);
        if (user.account_type !== "influencer") {
            return fail(INFLUENCER_ERROR.NOT_INFLUENCER);
        }

        const moved = await movePromo(client, {
            userId, type: "GRANT", signedAmount: amountUnits,
            source: "ADMIN_GRANT",
            reason: reason.trim(), actorId
        });
        if (!moved.ok) return moved;

        await writeAudit(client, {
            userId, actorId, action: "GRANT",
            newValue: {
                amountUnits,
                promoBalanceUnits: moved.promoBalanceUnits
            },
            reason: reason.trim()
        });

        return { ok: true, ...moved };

    });

}

/**
 * Admin promo clawback. Always allowed (safety
 * direction), reason required, audited; cannot take the
 * balance below zero.
 */
export async function revokePromo(
    db, userId, amountUnits, actorId, reason) {

    if (!isUser(userId)) {
        return fail(INFLUENCER_ERROR.INVALID_USER_ID);
    }
    if (!isAmount(amountUnits)) {
        return fail(INFLUENCER_ERROR.INVALID_AMOUNT);
    }

    return withAdminTx(db, actorId, reason, async (client) => {

        const user = await lockUser(client, userId);
        if (!user) return fail(INFLUENCER_ERROR.USER_NOT_FOUND);

        const moved = await movePromo(client, {
            userId, type: "REVOKE",
            signedAmount: -amountUnits,
            source: "ADMIN_REVOKE",
            reason: reason.trim(), actorId
        });
        if (!moved.ok) return moved;

        await writeAudit(client, {
            userId, actorId, action: "REVOKE",
            newValue: {
                amountUnits,
                promoBalanceUnits: moved.promoBalanceUnits
            },
            reason: reason.trim()
        });

        return { ok: true, ...moved };

    });

}

/**
 * Debit promo for one shop item, inside the shop's own
 * transaction (CueSkinService / BoardDesignService promo
 * branch). Every gate is checked here so no shop path
 * can spend promo by forgetting one: program on, account
 * marked, item on the config allowlist. The price is the
 * shop's server-side price, never the client's.
 *
 * @param {object} client open pg client, in transaction
 */
export async function debitPromoForShopItem(client, {
    userId, itemKey, priceUnits, referenceId = null
}) {

    if (!isUser(userId)) {
        return fail(INFLUENCER_ERROR.INVALID_USER_ID);
    }
    if (!isAmount(priceUnits)) {
        return fail(INFLUENCER_ERROR.INVALID_AMOUNT);
    }

    const config = await getInfluencerConfig(client);
    if (!config.programEnabled) {
        return fail(INFLUENCER_ERROR.PROGRAM_DISABLED);
    }
    if (!config.promoShopItems.includes(itemKey)) {
        return fail(INFLUENCER_ERROR.ITEM_NOT_PROMO_ELIGIBLE, {
            itemKey
        });
    }
    if (!(await isInfluencer(client, userId))) {
        return fail(INFLUENCER_ERROR.NOT_INFLUENCER);
    }

    return movePromo(client, {
        userId, type: "SHOP_SPEND",
        signedAmount: -priceUnits,
        source: "SHOP", referenceId
    });

}

/**
 * House-funded promo stake for a partner match vs an
 * AI/bot fill. Debited from the promo balance; a real
 * player's money is never on the other side of it.
 * Idempotent by matchId.
 */
export async function stakePromo(db, userId, amountUnits, matchId) {

    if (!isUser(userId)) {
        return fail(INFLUENCER_ERROR.INVALID_USER_ID);
    }
    if (!isAmount(amountUnits)) {
        return fail(INFLUENCER_ERROR.INVALID_AMOUNT);
    }

    const client = await db.connect();
    try {
        await client.query("BEGIN");
        const config = await getInfluencerConfig(client);
        if (!config.programEnabled) {
            await client.query("ROLLBACK");
            return fail(INFLUENCER_ERROR.PROGRAM_DISABLED);
        }
        if (!(await isInfluencer(client, userId))) {
            await client.query("ROLLBACK");
            return fail(INFLUENCER_ERROR.NOT_INFLUENCER);
        }
        const moved = await movePromo(client, {
            userId, type: "MATCH_STAKE",
            signedAmount: -amountUnits,
            source: "MATCH", referenceId: matchId
        });
        await client.query(moved.ok ? "COMMIT" : "ROLLBACK");
        return moved;
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        client.release();
    }

}

/**
 * Promo payout for a partner match win vs an AI/bot
 * fill. Credits the promo ledger only - never a wallet,
 * never total_winnings. Idempotent by matchId.
 */
export async function payoutPromoWin(
    db, userId, amountUnits, matchId) {

    if (!isUser(userId)) {
        return fail(INFLUENCER_ERROR.INVALID_USER_ID);
    }
    if (!isAmount(amountUnits)) {
        return fail(INFLUENCER_ERROR.INVALID_AMOUNT);
    }

    const client = await db.connect();
    try {
        await client.query("BEGIN");
        const config = await getInfluencerConfig(client);
        if (!config.programEnabled) {
            await client.query("ROLLBACK");
            return fail(INFLUENCER_ERROR.PROGRAM_DISABLED);
        }
        if (!(await isInfluencer(client, userId))) {
            await client.query("ROLLBACK");
            return fail(INFLUENCER_ERROR.NOT_INFLUENCER);
        }
        const moved = await movePromo(client, {
            userId, type: "MATCH_WIN",
            signedAmount: amountUnits,
            source: "MATCH", referenceId: matchId
        });
        await client.query(moved.ok ? "COMMIT" : "ROLLBACK");
        return moved;
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        client.release();
    }

}

/** Promo can NEVER be withdrawn. This exists to refuse. */
export function withdrawPromo() {
    return fail(INFLUENCER_ERROR.PROMO_NOT_WITHDRAWABLE, {
        reason: "Partner promo balance can never be withdrawn."
    });
}

/** Promo can NEVER convert to USDT. This exists to refuse. */
export function convertPromo() {
    return fail(INFLUENCER_ERROR.PROMO_NOT_CONVERTIBLE, {
        reason: "Partner promo balance can never be " +
            "converted to USDT. There is no exchange rate."
    });
}

/** Promo can NEVER transfer. This exists to refuse. */
export function transferPromo() {
    return fail(INFLUENCER_ERROR.PROMO_NOT_TRANSFERABLE, {
        reason: "Partner promo balance can never be " +
            "transferred to another account."
    });
}

// ---- boost + routing hook ----

/**
 * The win-target override in force for one match, or
 * null. Null unless EVERY gate is green: opponent is an
 * AI/bot fill (never a real player), program on, account
 * marked, boost not suspended, cap set, override set and
 * within the cap. Re-validated on every read, so lowering
 * the cap or flipping the kill-switch makes an existing
 * override inert immediately.
 */
export async function effectiveWinTarget(
    db, userId, { opponentKind } = {}) {

    if (opponentKind !== "AI" && opponentKind !== "BOT") {
        return { ok: true, override: null, reason: "REAL_OPPONENT" };
    }
    if (!isUser(userId)) {
        return { ok: true, override: null, reason: "NOT_INFLUENCER" };
    }

    const config = await getInfluencerConfig(db);
    if (!config.programEnabled) {
        return { ok: true, override: null, reason: "PROGRAM_DISABLED" };
    }
    if (config.winTargetCap === null) {
        return { ok: true, override: null, reason: "CAP_NOT_SET" };
    }
    if (!(await isInfluencer(db, userId))) {
        return { ok: true, override: null, reason: "NOT_INFLUENCER" };
    }

    const profile = await profileRow(db, userId);
    if (!profile || profile.boost_suspended) {
        return { ok: true, override: null, reason: "BOOST_SUSPENDED" };
    }
    if (!profile.win_target_override) {
        return { ok: true, override: null, reason: "NO_OVERRIDE" };
    }

    const checked = validateWinTargetBand(
        profile.win_target_override, config.winTargetCap);
    if (!checked.ok) {
        return { ok: true, override: null, reason: checked.error };
    }

    return { ok: true, override: checked.value, reason: "OVERRIDE" };

}

/**
 * Matchmaking routing decision for one queueing user
 * (see the wiring note in the header). A paid partner
 * queue is BOT_FILL_ONLY: never seated opposite a real
 * player. Free/practice queues route normally, and the
 * override still never applies vs a real opponent.
 */
export async function routeForQueue(
    db, userId, { entryFeeUnits = 0 } = {}) {

    if (!(await isInfluencer(db, userId))) {
        return { ok: true, route: "NORMAL", override: null };
    }

    if (Number(entryFeeUnits) > 0) {
        const boost = await effectiveWinTarget(
            db, userId, { opponentKind: "BOT" });
        return {
            ok: true,
            route: "BOT_FILL_ONLY",
            override: boost.override,
            reason: "PARTNER_PAID_QUEUE"
        };
    }

    return {
        ok: true, route: "NORMAL", override: null,
        reason: "PARTNER_FREE_QUEUE"
    };

}

/**
 * Pairwise form for matchmaking: may these two users be
 * seated opposite each other at this fee? A paid pairing
 * involving a partner account and anyone else is refused
 * - the partner gets a bot fill, the real player gets a
 * normal match.
 */
export async function pairingAllowed(
    db, userAId, userBId, { entryFeeUnits = 0 } = {}) {

    if (!(Number(entryFeeUnits) > 0)) {
        return { ok: true, allowed: true };
    }

    const [a, b] = await Promise.all([
        isInfluencer(db, userAId),
        isInfluencer(db, userBId)
    ]);

    if (a || b) {
        return {
            ok: true, allowed: false,
            error: INFLUENCER_ERROR.PARTNER_ACCOUNT,
            reason: "PARTNER_PAID_PAIRING_REFUSED"
        };
    }

    return { ok: true, allowed: true };

}

/**
 * Log one partner match (append-only, once per match).
 * A boosted match vs a real player is refused here and
 * by the table CHECK: the log must never be able to
 * describe one, because one must never happen.
 */
export async function recordInfluencerMatch(db, {
    userId, matchId, opponentKind, winTargetOverride = null,
    aiLevel = null, result,
    promoStakeUnits = 0, promoPayoutUnits = 0
} = {}) {

    if (!isUser(userId)) {
        return fail(INFLUENCER_ERROR.INVALID_USER_ID);
    }
    if (!["AI", "BOT", "REAL"].includes(opponentKind) ||
        !["WIN", "LOSS", "VOID"].includes(result) ||
        typeof matchId !== "string" || !matchId) {
        return fail("INVALID_MATCH_LOG");
    }
    if (opponentKind === "REAL" && winTargetOverride) {
        return fail(INFLUENCER_ERROR.BOOST_VS_REAL_REFUSED);
    }
    if (!(await isInfluencer(db, userId))) {
        return fail(INFLUENCER_ERROR.NOT_INFLUENCER);
    }

    const { rows } = await db.query(
        `INSERT INTO influencer_match_log
             (user_id, match_id, opponent_kind,
              win_target_override, ai_level, result,
              promo_stake_units, promo_payout_units)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8)
         ON CONFLICT (user_id, match_id) DO NOTHING
         RETURNING id`,
        [userId, matchId, opponentKind,
            winTargetOverride
                ? JSON.stringify(winTargetOverride) : null,
            aiLevel, result,
            Math.max(0, Math.trunc(promoStakeUnits) || 0),
            Math.max(0, Math.trunc(promoPayoutUnits) || 0)]);

    return {
        ok: true,
        recorded: rows.length > 0,
        duplicate: rows.length === 0
    };

}

// ---- admin reads ----

export async function listInfluencers(db) {

    const { rows } = await db.query(
        `SELECT u.id, u.username, u.account_type,
                p.win_target_override, p.boost_suspended,
                p.marked_by, p.marked_at,
                COALESCE(w.balance_units, 0) AS balance_units
           FROM users u
           LEFT JOIN influencer_profiles p ON p.user_id = u.id
           LEFT JOIN promo_wallets w ON w.user_id = u.id
          WHERE u.account_type = 'influencer'
          ORDER BY u.username ASC NULLS LAST, u.id ASC`);

    return {
        ok: true,
        influencers: rows.map((r) => shapeProfile(
            r,
            {
                win_target_override: r.win_target_override,
                boost_suspended: r.boost_suspended,
                marked_by: r.marked_by,
                marked_at: r.marked_at
            },
            r.balance_units))
    };

}

/** One partner account: profile + ledger + matches + audit. */
export async function getInfluencerDetail(db, userId) {

    if (!isUser(userId)) {
        return fail(INFLUENCER_ERROR.INVALID_USER_ID);
    }

    const { rows } = await db.query(
        `SELECT id, username, account_type FROM users
          WHERE id = $1`,
        [userId]);
    if (!rows.length) {
        return fail(INFLUENCER_ERROR.USER_NOT_FOUND);
    }

    const [profile, balance, history, matches, audit] =
        await Promise.all([
            profileRow(db, userId),
            promoBalanceIn(db, userId),
            promoHistory(db, userId, 50),
            db.query(
                `SELECT match_id, opponent_kind,
                        win_target_override, ai_level, result,
                        promo_stake_units, promo_payout_units,
                        created_at
                   FROM influencer_match_log
                  WHERE user_id = $1
                  ORDER BY created_at DESC, id DESC
                  LIMIT 50`,
                [userId]),
            db.query(
                `SELECT action, old_value, new_value, reason,
                        actor_id, created_at
                   FROM influencer_audit
                  WHERE user_id = $1
                  ORDER BY created_at DESC, id DESC
                  LIMIT 50`,
                [userId])
        ]);

    return {
        ok: true,
        influencer: shapeProfile(rows[0], profile, balance),
        promoHistory: history.entries,
        matches: matches.rows.map((r) => ({
            matchId: r.match_id,
            opponentKind: r.opponent_kind,
            winTargetOverride: r.win_target_override,
            aiLevel: r.ai_level,
            result: r.result,
            promoStakeUnits: Number(r.promo_stake_units),
            promoPayoutUnits: Number(r.promo_payout_units),
            createdAt: r.created_at
        })),
        audit: audit.rows.map((r) => ({
            action: r.action,
            oldValue: r.old_value,
            newValue: r.new_value,
            reason: r.reason,
            actorId: r.actor_id,
            createdAt: r.created_at
        }))
    };

}

/** Recent program-config audit rows (admin read). */
export async function listInfluencerConfigAudit(db, limit = 50) {

    const capped = Math.min(200, Math.max(1,
        Number.parseInt(limit, 10) || 50));

    const { rows } = await db.query(
        `SELECT action, old_value, new_value, reason,
                actor_id, user_id, created_at
           FROM influencer_audit
          ORDER BY created_at DESC, id DESC
          LIMIT $1`,
        [capped]);

    return {
        ok: true,
        audit: rows.map((r) => ({
            action: r.action,
            oldValue: r.old_value,
            newValue: r.new_value,
            reason: r.reason,
            actorId: r.actor_id,
            userId: r.user_id,
            createdAt: r.created_at
        }))
    };

}

export default {
    INFLUENCER_ERROR,
    DEFAULT_INFLUENCER_CONFIG,
    validateWinTargetBand,
    validateInfluencerConfigField,
    getInfluencerConfig,
    updateInfluencerConfig,
    getAccountType,
    isInfluencer,
    assertPaidEntryAllowed,
    markInfluencer,
    unmarkInfluencer,
    setWinTargetOverride,
    clearWinTargetOverride,
    setBoostSuspended,
    promoBalance,
    promoHistory,
    grantPromo,
    revokePromo,
    debitPromoForShopItem,
    stakePromo,
    payoutPromoWin,
    withdrawPromo,
    convertPromo,
    transferPromo,
    effectiveWinTarget,
    routeForQueue,
    pairingAllowed,
    recordInfluencerMatch,
    listInfluencers,
    getInfluencerDetail,
    listInfluencerConfigAudit
};
