import pool from "../config/database.js";

/**
 * PLATFORM_ADMIN - may read the admin panel (players, live state,
 * ledger, deposits, withdrawals, fees) and suspend / reinstate
 * player accounts.
 *
 * Kept outside OperatorAuthorityService on purpose: that service's
 * GRANTABLE list is pinned by several test suites, and the admin
 * capability is provisioned only from the command line
 * (scripts/grant-admin.mjs), never over HTTP.
 *
 * ---- RECOVERY ALLOWLIST (Wave24-D) ----
 * The owner account was opened with javedarif100@gmail.com, but a
 * Google sign-in creates a plain player and no seed/env ever
 * granted it PLATFORM_ADMIN, so /admin answered 403. Recovery:
 * an email on the PLATFORM_ADMIN_EMAILS allowlist (comma list;
 * unset = the documented owner default below, set-but-empty =
 * disabled) is granted the SAME durable user_authorities row the
 * CLI writes - but only on proof the caller owns that address:
 * a Google profile with email_verified, or an account whose
 * email_verified_at is set (verification code / reset link).
 * A password account that merely typed the address at sign-up
 * proves nothing and is never granted. An explicit revocation
 * (revoked row, no active row) wins over the allowlist: recovery
 * never silently undoes `grant-admin.mjs --revoke`; re-granting
 * after a revoke is a CLI act again.
 */
export const PLATFORM_ADMIN = "PLATFORM_ADMIN";

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Owner recovery default; override/disable via the env var. */
export const DEFAULT_PLATFORM_ADMIN_EMAILS =
    Object.freeze(["javedarif100@gmail.com"]);

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The allowlist. PLATFORM_ADMIN_EMAILS unset -> the owner default.
 * Set (even to "") -> exactly what it says; "" disables recovery.
 */
export function platformAdminEmails(env = process.env) {
    const raw = env ? env.PLATFORM_ADMIN_EMAILS : undefined;
    if (raw === undefined || raw === null) {
        return [...DEFAULT_PLATFORM_ADMIN_EMAILS];
    }
    return String(raw).split(",")
        .map((e) => e.trim().toLowerCase())
        .filter((e) => e.length <= 100 && EMAIL_SHAPE.test(e));
}

function normalise(value) {
    return typeof value === "string" ? value.trim().toLowerCase() : "";
}

/**
 * Grant PLATFORM_ADMIN to an allowlisted, proven owner.
 *
 * @param {string} userId
 * @param {object} [options]
 * @param {object} [options.db]
 * @param {object} [options.env]
 * @param {string} [options.verifiedEmail] - an address a provider
 *        has just verified for THIS account (Google
 *        email_verified). Without it, the account's own
 *        email_verified_at is the proof.
 * @returns {Promise<boolean>} true when an active grant stands.
 */
export async function ensureAllowlistedPlatformAdmin(userId, {
    db = pool, env = process.env, verifiedEmail = null
} = {}) {
    if (typeof userId !== "string" || !UUID_SHAPE.test(userId)) {
        return false;
    }
    const allowlist = platformAdminEmails(env);
    if (allowlist.length === 0) {
        return false;
    }
    const proven = normalise(verifiedEmail);
    if (proven && !allowlist.includes(proven)) {
        return false;
    }
    const user = (await db.query(
        `SELECT email, email_verified_at, status FROM users
          WHERE id = $1`,
        [userId])).rows[0];
    if (!user || user.status !== "ACTIVE") {
        return false;
    }
    if (!proven) {
        // No provider proof in hand: only a previously verified
        // account address counts.
        if (!user.email_verified_at ||
            !allowlist.includes(normalise(user.email))) {
            return false;
        }
    } else if (normalise(user.email) === proven &&
               !user.email_verified_at) {
        // Google just proved this account's address; record it so
        // the gate path (and withdrawal hold) see it too.
        await db.query(
            `UPDATE users SET email_verified_at = NOW(),
                    updated_at = NOW()
              WHERE id = $1 AND email_verified_at IS NULL`,
            [userId]);
    }
    // An explicit revocation wins over recovery.
    const hasActive = (await db.query(
        `SELECT 1 FROM user_authorities
          WHERE user_id = $1 AND authority = $2
            AND revoked_at IS NULL
          LIMIT 1`,
        [userId, PLATFORM_ADMIN])).rows.length > 0;
    if (!hasActive) {
        const wasRevoked = (await db.query(
            `SELECT 1 FROM user_authorities
              WHERE user_id = $1 AND authority = $2
                AND revoked_at IS NOT NULL
              LIMIT 1`,
            [userId, PLATFORM_ADMIN])).rows.length > 0;
        if (wasRevoked) {
            return false;
        }
    }
    await db.query(
        `INSERT INTO user_authorities (user_id, authority, granted_by)
         VALUES ($1, $2, NULL)
         ON CONFLICT (user_id, authority)
             WHERE revoked_at IS NULL DO NOTHING`,
        [userId, PLATFORM_ADMIN]);
    return true;
}

/** ensureAllowlistedPlatformAdmin that never breaks sign-in. */
export async function ensureAllowlistedPlatformAdminGuarded(
    userId, options = {}) {
    try {
        return await ensureAllowlistedPlatformAdmin(userId, options);
    } catch (error) {
        console.error("[admin] allowlist recovery failed: " +
            (error && error.name ? error.name : "Error"));
        return false;
    }
}

export async function isPlatformAdmin(userId, { db = pool, env } = {}) {
    if (typeof userId !== "string" || !UUID_SHAPE.test(userId)) {
        return false;
    }
    const { rows } = await db.query(
        `SELECT 1
           FROM user_authorities ua
           JOIN users u ON u.id = ua.user_id
          WHERE ua.user_id = $1
            AND ua.authority = $2
            AND ua.revoked_at IS NULL
            AND u.status = 'ACTIVE'
          LIMIT 1`,
        [userId, PLATFORM_ADMIN]
    );
    if (rows.length > 0) {
        return true;
    }
    // Recovery: a signed-in, email-verified allowlisted owner is
    // granted the durable row on first reaching an admin gate, so
    // an existing session recovers without re-login. Unverified
    // or non-allowlisted accounts get nothing.
    return ensureAllowlistedPlatformAdmin(userId,
        env === undefined ? { db } : { db, env });
}

/** Express middleware. Must run AFTER authenticate. */
export function requirePlatformAdmin({ check = isPlatformAdmin } = {}) {
    return async function platformAdminGate(req, res, next) {
        try {
            if (await check(req.userId)) {
                return next();
            }
            return res.status(403).json({
                success: false,
                error: "NOT_PLATFORM_ADMIN"
            });
        } catch (error) {
            console.error("[admin] authority check failed:", error);
            return res.status(500).json({
                success: false,
                error: "AUTHORITY_CHECK_FAILED"
            });
        }
    };
}

export default isPlatformAdmin;
