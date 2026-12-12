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
 */
export const PLATFORM_ADMIN = "PLATFORM_ADMIN";

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function isPlatformAdmin(userId, { db = pool } = {}) {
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
    return rows.length > 0;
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
