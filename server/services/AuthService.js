import crypto from "crypto";
import jwt from "jsonwebtoken";

import pool from "../config/database.js";
import { passwordHashGate } from "./PasswordHashGate.js";
import WalletService from "./WalletService.js";
import AffiliateService from "./AffiliateService.js";
import InviteRewardService from "./InviteRewardService.js";
import { refreshDecision } from "./refreshTokenPolicy.js";
import { isReservedUsername }
    from "../../shared/chat/reservedUsernames.js";

import {
    ACCESS_TOKEN_SECRET,
    REFRESH_TOKEN_SECRET,
    ACCESS_TOKEN_TTL,
    REFRESH_TOKEN_TTL_DAYS,
    BCRYPT_ROUNDS,
    TOKEN_ISSUER
} from "../config/auth.js";

// ============================================================
// AUTH SERVICE
// ============================================================
//
// Short-lived access JWT for requests, long-lived refresh token
// persisted in `refresh_tokens` so sessions can actually be
// revoked (ban an account, log out a device, kill a stolen
// token). See database/migrations/001_auth.sql.

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,30}$/;

// The one message register() gives when the 18+ box was not ticked.
// LoginView shows it beside the box (SAFE_REGISTER_MESSAGES there).
export const AGE_CONFIRMATION_REQUIRED =
    "Please confirm you are 18 or older.";

/**
 * Step497 audit: login/refresh refusals carry their HTTP
 * classification. Before this, AuthController answered 401 for
 * EVERY login/refresh error - a missing password, a suspended
 * account with the right password, and a database outage all
 * read as "wrong credentials": the login throttle counted them
 * as wrong passwords, and the client treated a refresh 401 as
 * a dead session and logged the player out. Only a genuine
 * credential/session refusal is 401 now; anything untagged is
 * an internal error and the controller answers a generic 500.
 */
export function authRefusal(message, code, status) {
    const error = new Error(message);
    error.code = code;
    error.status = status;
    error.isAuthRefusal = true;
    return error;
}

export default class AuthService {

    // --------------------------------------------------------
    // Helpers
    // --------------------------------------------------------

    static _hashToken(token) {

        return crypto
            .createHash("sha256")
            .update(token)
            .digest("hex");

    }

    static _signAccessToken(user) {

        return jwt.sign(
            {
                sub: user.id,
                username: user.username
            },
            ACCESS_TOKEN_SECRET,
            {
                expiresIn: ACCESS_TOKEN_TTL,
                issuer: TOKEN_ISSUER,
                algorithm: "HS256"
            }
        );

    }

    /**
     * Verifies an access token and returns its payload.
     * Throws if the token is invalid, expired, or not ours.
     *
     * Used by both the Express middleware and the Socket.IO
     * handshake, so there is exactly one definition of "valid".
     */
    static verifyAccessToken(token) {

        return jwt.verify(
            token,
            ACCESS_TOKEN_SECRET,
            { issuer: TOKEN_ISSUER, algorithms: ["HS256"] }
        );

    }

    /**
     * Issues a refresh token and records its hash.
     *
     * The raw token goes to the client and is never stored. Only
     * the SHA-256 lands in the database.
     */
    static async _issueRefreshToken(
        client,
        userId,
        context = {}
    ) {

        const token = jwt.sign(
            {
                sub: userId,
                jti: crypto.randomUUID()
            },
            REFRESH_TOKEN_SECRET,
            {
                expiresIn: `${REFRESH_TOKEN_TTL_DAYS}d`,
                issuer: TOKEN_ISSUER,
                algorithm: "HS256"
            }
        );

        const expiresAt = new Date(
            Date.now() +
            REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000
        );

        const result = await client.query(
            `
            INSERT INTO refresh_tokens (
                user_id,
                token_hash,
                expires_at,
                user_agent,
                ip_address
            )
            VALUES ($1, $2, $3, $4, $5)
            RETURNING id
            `,
            [
                userId,
                AuthService._hashToken(token),
                expiresAt,
                context.userAgent || null,
                context.ipAddress || null
            ]
        );

        return {
            token,
            id: result.rows[0].id,
            expiresAt
        };

    }

    static _publicUser(row) {

        return {
            id: row.id,
            username: row.username,
            email: row.email,
            avatar: row.avatar,
            level: row.level,
            exp: row.exp,
            rating: row.rating,
            country: row.country,
            status: row.status,
            // Whether the CURRENT address is confirmed (migration
            // 041, AccountRecoveryService). False until then.
            emailVerified: Boolean(row.email_verified_at),
            // Whether Facebook is connected; never the id itself.
            facebookLinked: Boolean(row.facebook_id),
            // Whether Google is connected; never the id itself.
            // (2026-12-11, migration 048.)
            googleLinked: Boolean(row.google_id),
            createdAt: row.created_at
        };

    }

    // --------------------------------------------------------
    // Facebook sign-in support (2026-12-07)
    // --------------------------------------------------------

    /**
     * A full session for a player FacebookAuthService has already
     * identified: the same access token and refresh token a password
     * login gets, issued by the same code.
     */
    static async issueSession(userId, { userAgent = null, ipAddress = null } = {}) {

        const result = await pool.query(
            "SELECT * FROM users WHERE id = $1", [userId]);

        const user = result.rows[0];

        if (!user) {
            throw new Error("No such player.");
        }

        const refresh = await AuthService._issueRefreshToken(
            pool, user.id, { userAgent, ipAddress });

        return {
            user: AuthService._publicUser(user),
            accessToken: AuthService._signAccessToken(user),
            refreshToken: refresh.token,
            refreshExpiresAt: refresh.expiresAt
        };

    }

    /**
     * Whose live session a refresh token is, checked as refresh()
     * checks it but read-only: nothing is rotated or revoked. Null
     * for anything that is not a live, unrotated token.
     */
    static async userIdForRefreshToken(refreshToken) {

        if (!refreshToken) {
            return null;
        }

        let payload;

        try {
            payload = jwt.verify(
                refreshToken,
                REFRESH_TOKEN_SECRET,
                { issuer: TOKEN_ISSUER, algorithms: ["HS256"] }
            );
        } catch {
            return null;
        }

        const result = await pool.query(
            `SELECT user_id FROM refresh_tokens
             WHERE token_hash = $1
             AND rotated_to IS NULL
             AND revoked_at IS NULL
             AND expires_at > NOW()`,
            [AuthService._hashToken(refreshToken)]
        );

        const row = result.rows[0];

        return row && String(row.user_id) === String(payload.sub)
            ? row.user_id
            : null;

    }

    // --------------------------------------------------------
    // REGISTER
    // --------------------------------------------------------

    static async register({
        username,
        email,
        password,
        country = null,
        ageConfirmed = false,
        userAgent = null,
        ipAddress = null,
        referralCode = null,
        referralSource = "manual",
        deviceId = null
    }) {

        if (!USERNAME_PATTERN.test(username || "")) {

            throw new Error(
                "Username must be 3-30 characters, letters, numbers or underscore."
            );

        }

        // No official-looking reserved usernames.
        if (isReservedUsername(username)) {

            throw new Error("That username is reserved.");

        }

        if (!EMAIL_PATTERN.test(email || "")) {

            throw new Error("A valid email address is required.");

        }

        if (typeof password!=="string" || password.length < 8 || password.length>128) {

            throw new Error(
                "Password must be at least 8 characters."
            );

        }

        // ---- 18+ (2026-12-07) ----
        //
        // The create-account form's "I'm 18 or older" box, checked
        // here as well as on the page: no account is created without
        // it. Strictly `true` - a string "true", a 1 or a missing
        // field is a no. Recorded as age_confirmed_at (migration
        // 044), a self-declaration that verifies nothing.
        if (ageConfirmed !== true) {

            throw new Error(AGE_CONFIRMATION_REQUIRED);

        }

        // Step 157 (2026-12-18): same pattern as Step 156's
        // login() fix. The duplicate check runs as a one-shot
        // pool.query and the bcrypt hash runs WITHOUT holding a
        // pool client or an open transaction. Previously
        // BEGIN -> SELECT -> hash held one of the pool's
        // (default 10) clients plus a transaction across ~0.8 s
        // of pure-JS bcryptjs work, so a signup burst queued on
        // the pool in batches. The pre-check preserves the old
        // behaviour for an already-registered email/username:
        // the same deliberately vague error (naming which field
        // collided turns this endpoint into an account
        // enumeration oracle) and no hash spent on it. Only
        // after hashing is a short transaction opened; the
        // duplicate check is repeated inside it, and the
        // case-insensitive unique indexes
        // (users_email_lower_key / users_username_lower_key,
        // migration 000) remain the final guard - a racer that
        // commits between the re-check and the INSERT surfaces
        // as a unique violation, mapped below to the same vague
        // error. Unavoidable ordering change: a duplicate
        // created during the hash is now refused after the hash
        // instead of before it.
        const existing = await pool.query(
            `
            SELECT id
            FROM users
            WHERE LOWER(email) = LOWER($1)
            OR LOWER(username) = LOWER($2)
            `,
            [email, username]
        );

        if (existing.rows.length > 0) {

            throw new Error(
                "An account with those details already exists."
            );

        }

        // Step 304: through the shared password-hash gate
        // (bounded concurrency + queue, shed as SERVER_BUSY).
        const passwordHash = await passwordHashGate.hash(
            password,
            BCRYPT_ROUNDS
        );

        const client = await pool.connect();

        try {

            await client.query("BEGIN");

            const raced = await client.query(
                `
                SELECT id
                FROM users
                WHERE LOWER(email) = LOWER($1)
                OR LOWER(username) = LOWER($2)
                `,
                [email, username]
            );

            if (raced.rows.length > 0) {

                throw new Error(
                    "An account with those details already exists."
                );

            }

            const userResult = await client.query(
                `
                INSERT INTO users (
                    username,
                    email,
                    password_hash,
                    level,
                    exp,
                    rating,
                    country,
                    age_confirmed_at,
                    created_at,
                    updated_at
                )
                VALUES ($1, $2, $3, 1, 0, 1000, $4, NOW(), NOW(), NOW())
                RETURNING *
                `,
                [
                    username,
                    email.toLowerCase(),
                    passwordHash,
                    country
                ]
            );

            const user = userResult.rows[0];

            // Affiliate attribution (plan §7): set once, here,
            // at account creation, behind a SAVEPOINT so a
            // tracking fault can never fail the signup. An
            // absent/unknown/self code attributes nothing.
            const attribution =
                await AffiliateService.attributeReferralGuarded(
                client, {
                    inTransaction: true,
                    referredUserId: user.id,
                    code: referralCode,
                    source: referralSource,
                    ipAddress,
                    deviceId
                });

            const refresh =
                await AuthService._issueRefreshToken(
                    client,
                    user.id,
                    { userAgent, ipAddress }
                );

            await client.query("COMMIT");

            // Wallet creation runs after COMMIT because
            // WalletService uses its own pool connection and would
            // not see this transaction's uncommitted user row.
            await WalletService.createWallet(user.id);

            // Step460O: admin-window invite reward (demo,
            // non-withdrawable), granted only on a fresh
            // attribution and only inside its window.
            // Guarded - a reward fault never fails signup.
            const inviteReward = attribution &&
                attribution.attributed
                ? await InviteRewardService
                    .grantForSignupGuarded(pool, {
                        referrerUserId:
                            attribution.referrerUserId,
                        referredUserId: user.id,
                        flags: attribution.flags || []
                    })
                : null;

            return {
                invite: attribution &&
                    attribution.attributed ? {
                        attributed: true,
                        friendAdded:
                            attribution.friendAdded === true,
                        reward: inviteReward
                    } : { attributed: false },
                user: AuthService._publicUser(user),
                accessToken:
                    AuthService._signAccessToken(user),
                refreshToken: refresh.token,
                refreshExpiresAt: refresh.expiresAt
            };

        } catch (error) {

            await client.query("ROLLBACK");

            // Step 157: a concurrent signup that committed
            // between the in-transaction re-check and the INSERT
            // trips a case-insensitive unique index instead of
            // the re-check. Report it exactly as the re-check
            // would have - never leak the raw constraint error
            // (it names the colliding field).
            if (error && error.code === "23505" &&
                (error.constraint === "users_email_lower_key" ||
                 error.constraint === "users_username_lower_key")) {

                throw new Error(
                    "An account with those details already exists."
                );

            }

            throw error;

        } finally {

            client.release();

        }

    }

    // --------------------------------------------------------
    // LOGIN
    // --------------------------------------------------------

    static async login({
        identifier,
        password,
        userAgent = null,
        ipAddress = null
    }) {

        if (!identifier || !password) {

            throw authRefusal(
                "Email/username and password are required.",
                "CREDENTIALS_REQUIRED", 400);

        }

        // Step 156 (2026-12-18): the user row is fetched with a
        // one-shot pool.query and the bcrypt compare runs WITHOUT
        // holding a pool client or an open transaction. Previously
        // BEGIN -> SELECT -> compare held one of the pool's
        // (default 10) clients across ~0.8 s of pure-JS bcryptjs
        // work, so a login burst queued on the pool in batches.
        // Only after a valid password is a short transaction
        // opened to issue the refresh token; the row is re-read
        // FOR UPDATE inside it and the status re-checked, so an
        // account suspended (or deleted) during the compare
        // cannot be issued a token.
        const userResult = await pool.query(
            `
            SELECT *
            FROM users
            WHERE LOWER(email) = LOWER($1)
            OR LOWER(username) = LOWER($1)
            LIMIT 1
            `,
            [identifier]
        );

        const user = userResult.rows[0];

        // Compare against a dummy hash when the user does not
        // exist, so a missing account and a wrong password
        // take the same amount of time. Skipping this leaks
        // which emails are registered via response timing.
        const hash =
            user?.password_hash ||
            "$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinva";

        // Step 304: through the shared password-hash gate.
        // Admission depends only on global load, so a shed
        // (SERVER_BUSY) is identical for a real account, a
        // wrong password and a name that does not exist.
        const passwordValid = await passwordHashGate.compare(
            password,
            hash
        );

        if (!user || !passwordValid) {

            throw authRefusal("Invalid credentials.",
                "INVALID_CREDENTIALS", 401);

        }

        if (user.status && user.status !== "ACTIVE") {

            throw authRefusal(
                `Account is ${user.status.toLowerCase()}.`,
                "ACCOUNT_NOT_ACTIVE", 403);

        }

        const client = await pool.connect();

        try {

            await client.query("BEGIN");

            const freshResult = await client.query(
                `SELECT * FROM users WHERE id = $1 FOR UPDATE`,
                [user.id]
            );

            const fresh = freshResult.rows[0];

            if (!fresh) {

                throw authRefusal("Invalid credentials.",
                "INVALID_CREDENTIALS", 401);

            }

            if (fresh.status && fresh.status !== "ACTIVE") {

                throw authRefusal(
                    `Account is ${fresh.status.toLowerCase()}.`,
                    "ACCOUNT_NOT_ACTIVE", 403);

            }

            const refresh =
                await AuthService._issueRefreshToken(
                    client,
                    fresh.id,
                    { userAgent, ipAddress }
                );

            await client.query(
                `
                UPDATE users
                SET last_login_at = NOW(),
                    updated_at = NOW()
                WHERE id = $1
                `,
                [fresh.id]
            );

            await client.query("COMMIT");

            return {
                user: AuthService._publicUser(fresh),
                accessToken:
                    AuthService._signAccessToken(fresh),
                refreshToken: refresh.token,
                refreshExpiresAt: refresh.expiresAt
            };

        } catch (error) {

            await client.query("ROLLBACK");

            throw error;

        } finally {

            client.release();

        }

    }

    // --------------------------------------------------------
    // REFRESH
    // --------------------------------------------------------
    //
    // Rotating: every refresh burns the presented token and issues
    // a new one with a fresh TTL (persistent login - see
    // refreshTokenPolicy.js). Presenting an already-rotated token
    // AFTER the short grace window means it was captured and
    // replayed, so every session for that user is revoked. Within
    // the grace window it is two tabs refreshing at once, or a
    // response lost to a deploy/restart and retried: a fresh token
    // is issued and nobody is logged out.

    static async refresh({
        refreshToken,
        userAgent = null,
        ipAddress = null
    }) {

        if (!refreshToken) {

            throw authRefusal("Refresh token is required.",
                "REFRESH_TOKEN_REQUIRED", 401);

        }

        let payload;

        try {

            payload = jwt.verify(
                refreshToken,
                REFRESH_TOKEN_SECRET,
                { issuer: TOKEN_ISSUER, algorithms: ["HS256"] }
            );

        } catch {

            throw authRefusal("Invalid or expired refresh token.",
                "REFRESH_TOKEN_INVALID", 401);

        }

        const tokenHash =
            AuthService._hashToken(refreshToken);

        const client = await pool.connect();

        try {

            await client.query("BEGIN");

            const tokenResult = await client.query(
                `
                SELECT *
                FROM refresh_tokens
                WHERE token_hash = $1
                FOR UPDATE
                `,
                [tokenHash]
            );

            const stored = tokenResult.rows[0];

            if (!stored) {

                throw authRefusal("Refresh token not recognised.",
                    "REFRESH_TOKEN_INVALID", 401);

            }

            // The tail of this token's rotation chain, if it was
            // rotated: the grace decision needs to know whether
            // the chain is still live or was ended by a logout,
            // password reset or admin revocation.
            let chainTail = null;

            if (stored.rotated_to) {

                const chainResult = await client.query(
                    `
                    WITH RECURSIVE chain AS (
                        SELECT id, revoked_at, rotated_to,
                               expires_at, 0 AS depth
                        FROM refresh_tokens
                        WHERE id = $1
                        UNION ALL
                        SELECT r.id, r.revoked_at, r.rotated_to,
                               r.expires_at, c.depth + 1
                        FROM refresh_tokens r
                        JOIN chain c ON r.id = c.rotated_to
                    )
                    SELECT * FROM chain
                    ORDER BY depth DESC
                    LIMIT 1
                    `,
                    [stored.rotated_to]
                );

                chainTail = chainResult.rows[0] || null;

            }

            const decision = refreshDecision({
                stored,
                chainTail
            });

            if (decision === "reuse") {

                // Replay of a spent token. Assume compromise and
                // invalidate the entire family.
                await client.query(
                    `
                    UPDATE refresh_tokens
                    SET revoked_at = NOW()
                    WHERE user_id = $1
                    AND revoked_at IS NULL
                    `,
                    [stored.user_id]
                );

                await client.query("COMMIT");

                throw authRefusal(
                    "Refresh token reuse detected. All sessions revoked.",
                    "REFRESH_TOKEN_REUSE", 401);

            }

            if (decision === "revoked") {

                // Logged out / reset / admin-revoked. Refuse this
                // token only - never the player's other sessions.
                throw authRefusal("Invalid or expired refresh token.",
                "REFRESH_TOKEN_INVALID", 401);

            }

            if (decision === "expired") {

                throw authRefusal("Refresh token has expired.",
                "REFRESH_TOKEN_EXPIRED", 401);

            }

            // "ok" rotates below; "grace" issues a fresh token
            // beside the chain the other tab/response already
            // created, leaving that chain untouched.

            const userResult = await client.query(
                `SELECT * FROM users WHERE id = $1`,
                [stored.user_id]
            );

            const user = userResult.rows[0];

            if (!user) {

                throw authRefusal("User no longer exists.",
                "REFRESH_TOKEN_INVALID", 401);

            }

            if (user.status && user.status !== "ACTIVE") {

                throw authRefusal(
                    `Account is ${user.status.toLowerCase()}.`,
                    "ACCOUNT_NOT_ACTIVE", 403);

            }

            const next =
                await AuthService._issueRefreshToken(
                    client,
                    user.id,
                    { userAgent, ipAddress }
                );

            if (decision === "ok") {

                await client.query(
                    `
                    UPDATE refresh_tokens
                    SET rotated_to = $1,
                        revoked_at = NOW()
                    WHERE id = $2
                    `,
                    [next.id, stored.id]
                );

            }

            await client.query("COMMIT");

            return {
                user: AuthService._publicUser(user),
                accessToken:
                    AuthService._signAccessToken(user),
                refreshToken: next.token,
                refreshExpiresAt: next.expiresAt
            };

        } catch (error) {

            try {
                await client.query("ROLLBACK");
            } catch {
                // The reuse-detection branch already committed.
            }

            throw error;

        } finally {

            client.release();

        }

    }

    // --------------------------------------------------------
    // LOGOUT
    // --------------------------------------------------------

    static async logout(refreshToken) {

        if (!refreshToken) {
            return { success: true };
        }

        await pool.query(
            `
            WITH RECURSIVE chain AS (
                SELECT id, rotated_to
                FROM refresh_tokens
                WHERE token_hash = $1
                UNION ALL
                SELECT r.id, r.rotated_to
                FROM refresh_tokens r
                JOIN chain c ON r.id = c.rotated_to
            )
            UPDATE refresh_tokens
            SET revoked_at = NOW()
            WHERE id IN (SELECT id FROM chain)
            AND revoked_at IS NULL
            `,
            [AuthService._hashToken(refreshToken)]
        );

        return { success: true };

    }

    static async logoutAll(userId) {

        await pool.query(
            `
            UPDATE refresh_tokens
            SET revoked_at = NOW()
            WHERE user_id = $1
            AND revoked_at IS NULL
            `,
            [userId]
        );

        return { success: true };

    }

    // --------------------------------------------------------
    // CURRENT USER
    // --------------------------------------------------------

    static async getById(userId) {

        const result = await pool.query(
            `SELECT * FROM users WHERE id = $1`,
            [userId]
        );

        if (result.rows.length === 0) {
            return null;
        }

        return AuthService._publicUser(result.rows[0]);

    }

}
