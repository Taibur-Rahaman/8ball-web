// ============================================================
// REFRESH TOKEN POLICY (persistent login, 2026-12-23)
// ============================================================
//
// Sir's rule: once logged in, never log the player out until
// they log out themselves. The only endings are manual logout,
// password reset/change, and admin suspension/revocation.
//
// The refresh token therefore lives a long time (365 days by
// default, see config/auth.js) and ROTATES: every refresh
// issues a fresh token with a fresh 365 days, so a player who
// opens the game at least once a year is never signed out.
// The 365-day cookie also stays under Chrome's 400-day
// Max-Age cap, which a longer value would silently hit.
//
// This module is the pure decision AuthService.refresh() makes
// about a presented token, extracted so it can be tested
// without a database:
//
//   "ok"      live, unrotated token: rotate it.
//   "grace"   the token was rotated moments ago and its
//             replacement chain is still live. This is NOT an
//             attack: it is two tabs refreshing at once, or a
//             refresh whose response was lost (deploy/restart)
//             and retried with the old cookie. Issue a fresh
//             token instead of nuking every session - the old
//             behaviour logged players out at random.
//   "reuse"   a rotated token replayed after the grace window,
//             or after its chain was revoked (logout, password
//             reset, admin): assume capture, revoke the family.
//   "revoked" a token revoked without rotation (manual logout,
//             password reset, admin). Refuse it, but do NOT
//             revoke the player's other sessions: replaying a
//             logged-out token must not be a logout-everywhere
//             button for whoever captured it.
//   "expired" past its expiry.

/**
 * How long a just-rotated token may be presented again and
 * still be treated as a concurrent refresh rather than a
 * replay. Long enough for a second tab or a lost response to
 * retry; short enough that a captured token is near-useless.
 */
export const ROTATION_GRACE_MS = 30 * 1000;

function timeOf(value) {

    if (!value) {
        return null;
    }

    const time = new Date(value).getTime();

    return Number.isFinite(time) ? time : null;

}

/**
 * @param {object} input
 * @param {object} input.stored - the refresh_tokens row for the
 *   presented token (expires_at, revoked_at, rotated_to).
 * @param {object|null} [input.chainTail] - the last row of the
 *   rotation chain starting at stored.rotated_to, or null.
 * @param {number} [input.now] - epoch ms.
 * @param {number} [input.graceMs]
 * @returns {"ok"|"grace"|"reuse"|"revoked"|"expired"}
 */
export function refreshDecision({
    stored,
    chainTail = null,
    now = Date.now(),
    graceMs = ROTATION_GRACE_MS
} = {}) {

    if (!stored) {
        return "revoked";
    }

    const expiresAt = timeOf(stored.expires_at);
    const expired = expiresAt !== null && expiresAt <= now;

    if (stored.rotated_to) {

        // Rotation stamps revoked_at on the old row, so that
        // timestamp is when it was rotated.
        const rotatedAt = timeOf(stored.revoked_at);

        // The chain is live only if its tail was never revoked
        // (a manual logout, password reset or admin revocation
        // revokes the tail) and has not expired.
        const tailExpiresAt = chainTail
            ? timeOf(chainTail.expires_at)
            : null;

        const chainLive = Boolean(chainTail) &&
            !chainTail.revoked_at &&
            (tailExpiresAt === null || tailExpiresAt > now);

        if (!expired && chainLive && rotatedAt !== null &&
            now - rotatedAt <= graceMs) {

            return "grace";

        }

        return "reuse";

    }

    if (stored.revoked_at) {
        return "revoked";
    }

    if (expired) {
        return "expired";
    }

    return "ok";

}
