import crypto from "crypto";

import pool from "../config/database.js";
import {
    passwordHashGate, isPasswordHashBusy
} from "./PasswordHashGate.js";
import { ACCESS_TOKEN_SECRET, BCRYPT_ROUNDS } from "../config/auth.js";
import { defaultMailer, resetLink, templates } from "../mail/Mailer.js";

// ============================================================
// ACCOUNT RECOVERY - password reset and email verification
// ============================================================
//
// ---- PASSWORD RESET ----
//
// requestPasswordReset(email) answers the SAME way whether or not
// an account uses that address - success, nothing else - so the
// form cannot be used to find out who plays here. When one does,
// a 256-bit random token goes to that address as a link and only
// its SHA-256 is stored. The link works for RESET_TTL_MS (30
// minutes) and once; asking again retires the previous link. One
// account gets at most one link a minute and RESET_HOURLY_CAP an
// hour, so the form cannot be used to flood someone's inbox. The
// email itself is sent after the response, so a send that is slow
// or fails cannot be timed either.
//
// resetPassword(token, password) spends the link and, in ONE
// transaction: sets the new password hash, records
// password_changed_at, retires every other outstanding link,
// revokes every refresh token the account holds (signed out
// everywhere), and marks the email confirmed - the link could only
// have been opened from that inbox. The new password must pass
// passwordProblems() and must not be the current one.
//
// ---- WHAT A WITHDRAWAL NEEDS FIRST ----
//
// createWithdrawalHoldGuard() stands in front of
// POST /api/payments/withdrawals (server.js) and refuses two cases:
//
//   EMAIL_NOT_CONFIRMED  the account's address was never confirmed
//                        (owner decision, 2026-12-06). Money does not
//                        leave an account whose recovery address is
//                        unproven - the common shape of a throwaway
//                        account with a made-up email.
//   WITHDRAWALS_PAUSED   the password was reset in the last
//                        WITHDRAWAL_HOLD_MS (24 hours). Someone who
//                        takes over a player's inbox can reset the
//                        password, but cannot also empty the balance
//                        in the same sitting.
//
// Play, deposits and cancelling a withdrawal already requested are
// not affected by either.
//
// ---- EMAIL VERIFICATION ----
//
// A 6-digit code goes to the account's CURRENT address. Stored as
// an HMAC (keyed from the server's access-token secret) over the
// user, the address and the code, so the table alone cannot be
// brute-forced. A code lives CODE_TTL_MS (10 minutes), allows
// CODE_MAX_ATTEMPTS guesses, works once, and only for the address
// it went to. A new code can be sent once a minute. While the
// address is unconfirmed the player may change it - that retires
// every outstanding code and reset link.
//
// Nothing here touches a wallet, an escrow or the ledger.

export const RESET_TTL_MS = 30 * 60_000;
export const RESET_COOLDOWN_MS = 60_000;
export const RESET_HOURLY_CAP = 5;

export const CODE_TTL_MS = 10 * 60_000;
export const CODE_RESEND_MS = 60_000;
export const CODE_MAX_ATTEMPTS = 5;

export const WITHDRAWAL_HOLD_MS = 24 * 60 * 60_000;

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

export const RECOVERY_ERROR = Object.freeze({
    INVALID_EMAIL: "INVALID_EMAIL",
    MAIL_UNAVAILABLE: "MAIL_UNAVAILABLE",
    MAIL_FAILED: "MAIL_FAILED",
    LINK_INVALID: "LINK_INVALID",
    LINK_EXPIRED: "LINK_EXPIRED",
    LINK_USED: "LINK_USED",
    WEAK_PASSWORD: "WEAK_PASSWORD",
    SAME_PASSWORD: "SAME_PASSWORD",
    NOT_FOUND: "NOT_FOUND",
    ALREADY_VERIFIED: "ALREADY_VERIFIED",
    RESEND_TOO_SOON: "RESEND_TOO_SOON",
    INVALID_CODE: "INVALID_CODE",
    NO_CODE: "NO_CODE",
    CODE_EXPIRED: "CODE_EXPIRED",
    CODE_WRONG: "CODE_WRONG",
    CODE_LOCKED: "CODE_LOCKED",
    EMAIL_UNAVAILABLE: "EMAIL_UNAVAILABLE",
    // Step 304: the password-hash gate shed the compare/hash
    // under load. The reset link is NOT spent; the player
    // retries after Retry-After. Same answer whatever the
    // account, so it leaks nothing about existence.
    SERVER_BUSY: "SERVER_BUSY"
});

/** The rules a new password is held to, by id. */
export const PASSWORD_RULE = Object.freeze({
    LENGTH: "LENGTH",
    NUMBER: "NUMBER",
    SYMBOL: "SYMBOL",
    TOO_LONG: "TOO_LONG"
});

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_MAX = 100;

/** 32 random bytes, base64url: exactly 43 characters. */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const CODE_PATTERN = /^\d{6}$/;

// ------------------------------------------------------------
// Pure helpers
// ------------------------------------------------------------

/** Trimmed and lower-cased, or null if it is not an address. */
export function normaliseEmail(value) {
    if (typeof value !== "string") {
        return null;
    }
    const email = value.trim().toLowerCase();
    return email.length <= EMAIL_MAX && EMAIL_PATTERN.test(email)
        ? email : null;
}

/** "cueking@gmail.com" -> "cue•••@gmail.com". Shown, never stored. */
export function maskEmail(email) {
    const text = String(email || "");
    const at = text.lastIndexOf("@");
    if (at <= 0) {
        return "•••";
    }
    const local = text.slice(0, at);
    const keep = Math.min(3, Math.max(1, local.length - 2));
    return `${local.slice(0, keep)}•••${text.slice(at)}`;
}

/** The rules a password fails, as PASSWORD_RULE ids. Empty = fine. */
export function passwordProblems(password) {
    if (typeof password !== "string") {
        return [PASSWORD_RULE.LENGTH, PASSWORD_RULE.NUMBER,
            PASSWORD_RULE.SYMBOL];
    }
    const problems = [];
    if (password.length < PASSWORD_MIN) {
        problems.push(PASSWORD_RULE.LENGTH);
    }
    if (password.length > PASSWORD_MAX) {
        problems.push(PASSWORD_RULE.TOO_LONG);
    }
    if (!/\d/.test(password)) {
        problems.push(PASSWORD_RULE.NUMBER);
    }
    if (!/[^A-Za-z0-9\s]/.test(password)) {
        problems.push(PASSWORD_RULE.SYMBOL);
    }
    return problems;
}

export function hashToken(token) {
    return crypto.createHash("sha256").update(token).digest("hex");
}

/** A fresh reset token: 32 random bytes, base64url. */
export function newResetToken() {
    return crypto.randomBytes(32).toString("base64url");
}

/** A fresh 6-digit code, uniformly from 000000 to 999999. */
export function newCode() {
    return String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
}

function codeKey(secret) {
    return crypto.createHmac("sha256", String(secret))
        .update("8ball:email-verification-code").digest();
}

/** HMAC of user, address and code, hex. */
export function codeHash(secret, userId, email, code) {
    return crypto.createHmac("sha256", codeKey(secret))
        .update(`${userId}\n${String(email).toLowerCase()}\n${code}`)
        .digest("hex");
}

function sameHex(a, b) {
    const x = Buffer.from(String(a), "hex");
    const y = Buffer.from(String(b), "hex");
    return x.length === y.length && x.length > 0 &&
        crypto.timingSafeEqual(x, y);
}

const time = (value) => new Date(value).getTime();

async function rollback(client) {
    try {
        await client.query("ROLLBACK");
    } catch {
        // the connection is released either way
    }
}

/**
 * Runs `work(client)` inside BEGIN ... COMMIT. `work` returns the
 * answer; `{ rollback: true, ... }` rolls back instead of
 * committing (the flag is removed from the answer).
 */
async function inTransaction(db, work) {
    const client = await db.connect();
    try {
        await client.query("BEGIN");
        const answer = await work(client);
        if (answer && answer.rollback) {
            await rollback(client);
            const { rollback: _drop, ...rest } = answer;
            return rest;
        }
        await client.query("COMMIT");
        return answer;
    } catch (error) {
        await rollback(client);
        throw error;
    } finally {
        client.release();
    }
}

function deliver(mailer, message, log) {
    return Promise.resolve()
        .then(() => mailer.send(message))
        .then((result) => {
            if (!result || result.ok !== true) {
                log(`[account] an account email was not delivered: ` +
                    `${result && result.reason ? result.reason : "unknown"}`);
            }
            return result;
        })
        .catch(() => {
            log("[account] an account email was not delivered: threw");
            return { ok: false };
        });
}

const warn = (line) => console.warn(line);

// ------------------------------------------------------------
// Password reset
// ------------------------------------------------------------

/**
 * Asks for a reset link. The answer never says whether the address
 * belongs to an account.
 *
 * @returns {Promise<object>} { success: true, delivery } or
 *   { success: false, reason } for a malformed address or a server
 *   with no way to send mail. `delivery` is the send in flight (or
 *   null) - the route does not wait for it.
 */
export async function requestPasswordReset(emailInput, {
    db = pool,
    mailer = defaultMailer(),
    now = new Date(),
    log = warn
} = {}) {

    const email = normaliseEmail(emailInput);

    if (!email) {
        return { success: false, reason: RECOVERY_ERROR.INVALID_EMAIL };
    }

    if (!mailer.canSendLinks) {
        return { success: false, reason: RECOVERY_ERROR.MAIL_UNAVAILABLE };
    }

    const message = await inTransaction(db, async (client) => {

        // Locked so two requests for one account cannot both pass
        // the once-a-minute check.
        const user = (await client.query(
            `SELECT id, email, status FROM users
             WHERE LOWER(email) = $1
             FOR UPDATE`,
            [email])).rows[0];

        if (!user || user.status !== "ACTIVE") {
            return null;
        }

        const recent = (await client.query(
            `SELECT COUNT(*)::int AS in_hour, MAX(created_at) AS latest
             FROM password_reset_tokens
             WHERE user_id = $1 AND created_at > $2`,
            [user.id, new Date(now.getTime() - 60 * 60_000)])).rows[0];

        if (recent.latest &&
            now.getTime() - time(recent.latest) < RESET_COOLDOWN_MS) {
            return null;
        }

        if (recent.in_hour >= RESET_HOURLY_CAP) {
            return null;
        }

        // Only the newest link works.
        await client.query(
            `UPDATE password_reset_tokens SET used_at = $2
             WHERE user_id = $1 AND used_at IS NULL`,
            [user.id, now]);

        const token = newResetToken();

        await client.query(
            `INSERT INTO password_reset_tokens
                 (user_id, token_hash, expires_at, created_at)
             VALUES ($1, $2, $3, $4)`,
            [user.id, hashToken(token),
                new Date(now.getTime() + RESET_TTL_MS), now]);

        return {
            to: user.email,
            ...templates.passwordReset({
                link: resetLink(mailer.publicUrl, token),
                minutes: RESET_TTL_MS / 60_000
            })
        };

    });

    return {
        success: true,
        delivery: message ? deliver(mailer, message, log) : null
    };

}

/**
 * Whether a reset link can still be used, and for which (masked)
 * address - so the screen can say "for cue•••@gmail.com".
 */
export async function checkResetToken(token, {
    db = pool,
    now = new Date()
} = {}) {

    if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) {
        return { success: false, reason: RECOVERY_ERROR.LINK_INVALID };
    }

    const row = (await db.query(
        `SELECT t.expires_at, t.used_at, u.email, u.status
         FROM password_reset_tokens t
         JOIN users u ON u.id = t.user_id
         WHERE t.token_hash = $1`,
        [hashToken(token)])).rows[0];

    if (!row || row.status !== "ACTIVE") {
        return { success: false, reason: RECOVERY_ERROR.LINK_INVALID };
    }

    if (row.used_at) {
        return { success: false, reason: RECOVERY_ERROR.LINK_USED };
    }

    if (time(row.expires_at) <= now.getTime()) {
        return { success: false, reason: RECOVERY_ERROR.LINK_EXPIRED };
    }

    return {
        success: true,
        emailMasked: maskEmail(row.email),
        expiresAt: new Date(row.expires_at).toISOString()
    };

}

/**
 * Spends a reset link and sets the new password.
 *
 * @returns {Promise<object>} { success: true, withdrawalsPausedUntil }
 *   or { success: false, reason, problems? }
 */
export async function resetPassword(token, password, {
    db = pool,
    mailer = defaultMailer(),
    now = new Date(),
    // Step 304: defaults run through the shared password-hash
    // gate; injected doubles (tests) bypass it unchanged.
    hash = (text) => passwordHashGate.hash(text, BCRYPT_ROUNDS),
    compare = (text, digest) => passwordHashGate.compare(text, digest),
    log = warn
} = {}) {

    if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) {
        return { success: false, reason: RECOVERY_ERROR.LINK_INVALID };
    }

    const problems = passwordProblems(password);

    if (problems.length > 0) {
        return {
            success: false, reason: RECOVERY_ERROR.WEAK_PASSWORD, problems
        };
    }

    // Step 156 (2026-12-18): the bcrypt compare + hash run
    // WITHOUT holding a pool client or row locks. Previously
    // both sat inside the transaction, holding a client and
    // FOR UPDATE locks on the link and user rows across ~1.6 s
    // of pure-JS bcryptjs work. Phase 1 reads unlocked and does
    // the CPU work (only when the link preliminarily looks
    // usable, so refused links cost no bcrypt, as before);
    // phase 2 re-reads both rows FOR UPDATE and re-validates
    // everything - including that password_hash is unchanged
    // since the compare - before writing.
    const seenLink = (await db.query(
        `SELECT id, user_id, expires_at, used_at
         FROM password_reset_tokens
         WHERE token_hash = $1`,
        [hashToken(token)])).rows[0];

    let seenUser = null;
    let samePassword = false;
    let digest = null;

    try {

        if (seenLink && !seenLink.used_at &&
            time(seenLink.expires_at) > now.getTime()) {

            seenUser = (await db.query(
                `SELECT id, email, password_hash, status FROM users
                 WHERE id = $1`,
                [seenLink.user_id])).rows[0] || null;

            if (seenUser && seenUser.status === "ACTIVE") {
                samePassword = await compare(
                    password, seenUser.password_hash);
                if (!samePassword) {
                    digest = await hash(password);
                }
            }

        }

    } catch (error) {

        // Step 304: shed by the password-hash gate before any
        // transaction opened, so the link is unspent and the
        // player can retry it after Retry-After.
        if (isPasswordHashBusy(error)) {
            return {
                success: false,
                reason: RECOVERY_ERROR.SERVER_BUSY,
                retryAfterSeconds: error.retryAfterSeconds
            };
        }
        throw error;

    }

    const outcome = await inTransaction(db, async (client) => {

        const link = (await client.query(
            `SELECT id, user_id, expires_at, used_at
             FROM password_reset_tokens
             WHERE token_hash = $1
             FOR UPDATE`,
            [hashToken(token)])).rows[0];

        if (!link) {
            return { rollback: true, success: false,
                reason: RECOVERY_ERROR.LINK_INVALID };
        }

        if (link.used_at) {
            return { rollback: true, success: false,
                reason: RECOVERY_ERROR.LINK_USED };
        }

        if (time(link.expires_at) <= now.getTime()) {
            return { rollback: true, success: false,
                reason: RECOVERY_ERROR.LINK_EXPIRED };
        }

        const user = (await client.query(
            `SELECT id, email, password_hash, status FROM users
             WHERE id = $1
             FOR UPDATE`,
            [link.user_id])).rows[0];

        if (!user || user.status !== "ACTIVE") {
            return { rollback: true, success: false,
                reason: RECOVERY_ERROR.LINK_INVALID };
        }

        // The compare in phase 1 was against seenUser's hash; if
        // the password changed in between, that verdict is stale
        // and the link's premise is gone - refuse, write nothing.
        if (!seenUser || user.password_hash !== seenUser.password_hash) {
            return { rollback: true, success: false,
                reason: RECOVERY_ERROR.LINK_INVALID };
        }

        if (samePassword) {
            return { rollback: true, success: false,
                reason: RECOVERY_ERROR.SAME_PASSWORD };
        }

        await client.query(
            `UPDATE users
             SET password_hash = $2,
                 password_changed_at = $3,
                 email_verified_at = COALESCE(email_verified_at, $3),
                 updated_at = $3
             WHERE id = $1`,
            [user.id, digest, now]);

        // This link and any other still outstanding.
        await client.query(
            `UPDATE password_reset_tokens SET used_at = $2
             WHERE user_id = $1 AND used_at IS NULL`,
            [user.id, now]);

        // Signed out everywhere: a refresh token issued under the
        // old password is a session the player may not own.
        await client.query(
            `UPDATE refresh_tokens SET revoked_at = $2
             WHERE user_id = $1 AND revoked_at IS NULL`,
            [user.id, now]);

        return { success: true, email: user.email };

    });

    if (!outcome.success) {
        return outcome;
    }

    deliver(mailer, {
        to: outcome.email,
        ...templates.passwordChanged({ holdHours: WITHDRAWAL_HOLD_MS / 3_600_000 })
    }, log);

    return {
        success: true,
        withdrawalsPausedUntil:
            new Date(now.getTime() + WITHDRAWAL_HOLD_MS).toISOString()
    };

}

/**
 * Operator set-password (Wave24-D): the fallback when no mail
 * transport is configured, so the reset link cannot be sent.
 * Called ONLY by scripts/set-password.mjs on the VM, where the
 * operator types the new password at a hidden prompt - it never
 * travels over HTTP, argv, chat or a log. Same effects as a
 * spent reset link: hash replaced, email marked confirmed (the
 * operator reached the account out-of-band), every refresh
 * token revoked, outstanding reset links retired.
 */
export async function adminSetPassword(userId, password, {
    db = pool,
    now = new Date(),
    hash = (text) => passwordHashGate.hash(text, BCRYPT_ROUNDS),
    compare = (text, digest) => passwordHashGate.compare(text, digest)
} = {}) {
    const problems = passwordProblems(password);
    if (problems.length > 0) {
        return { success: false,
            reason: RECOVERY_ERROR.WEAK_PASSWORD, problems };
    }
    // Step 156 (2026-12-18): same pattern as resetPassword -
    // compare + hash run unlocked, without holding a pool
    // client; the transaction then re-reads FOR UPDATE and
    // re-validates status and that password_hash is unchanged
    // since the compare before writing.
    const seenUser = (await db.query(
        `SELECT id, email, password_hash, status FROM users
         WHERE id = $1`, [userId])).rows[0] || null;
    let samePassword = false;
    let digest = null;
    try {
        if (seenUser && seenUser.status === "ACTIVE") {
            samePassword = await compare(password, seenUser.password_hash);
            if (!samePassword) {
                digest = await hash(password);
            }
        }
    } catch (error) {
        // Step 304: shed by the password-hash gate; nothing
        // was written, the operator retries.
        if (isPasswordHashBusy(error)) {
            return {
                success: false,
                reason: RECOVERY_ERROR.SERVER_BUSY,
                retryAfterSeconds: error.retryAfterSeconds
            };
        }
        throw error;
    }
    return inTransaction(db, async (client) => {
        const user = (await client.query(
            `SELECT id, email, password_hash, status FROM users
             WHERE id = $1 FOR UPDATE`, [userId])).rows[0];
        if (!user || user.status !== "ACTIVE") {
            return { rollback: true, success: false,
                reason: RECOVERY_ERROR.NOT_FOUND };
        }
        if (!seenUser || user.password_hash !== seenUser.password_hash) {
            return { rollback: true, success: false,
                reason: RECOVERY_ERROR.NOT_FOUND };
        }
        if (samePassword) {
            return { rollback: true, success: false,
                reason: RECOVERY_ERROR.SAME_PASSWORD };
        }
        await client.query(
            `UPDATE users
             SET password_hash = $2, password_changed_at = $3,
                 email_verified_at = COALESCE(email_verified_at, $3),
                 updated_at = $3
             WHERE id = $1`,
            [user.id, digest, now]);
        await client.query(
            `UPDATE password_reset_tokens SET used_at = $2
             WHERE user_id = $1 AND used_at IS NULL`,
            [user.id, now]);
        await client.query(
            `UPDATE refresh_tokens SET revoked_at = $2
             WHERE user_id = $1 AND revoked_at IS NULL`,
            [user.id, now]);
        return { success: true, email: user.email,
            withdrawalsPausedUntil:
                new Date(now.getTime() + WITHDRAWAL_HOLD_MS)
                    .toISOString() };
    });
}

// ------------------------------------------------------------
// What a withdrawal needs first
// ------------------------------------------------------------

export const HOLD_REASON = Object.freeze({
    EMAIL_NOT_CONFIRMED: "EMAIL_NOT_CONFIRMED",
    WITHDRAWALS_PAUSED: "WITHDRAWALS_PAUSED"
});

/**
 * { held: true, reason, until } when this player may not request a
 * withdrawal yet: an unconfirmed address (until null - it lifts
 * when they confirm), or the 24 hours after a password reset.
 * An unknown player is not held here; the route answers for them.
 */
export async function withdrawalHold(userId, {
    db = pool,
    now = new Date()
} = {}) {

    const row = (await db.query(
        `SELECT email_verified_at, password_changed_at
         FROM users WHERE id = $1`,
        [userId])).rows[0];

    if (!row) {
        return { held: false, reason: null, until: null };
    }

    if (!row.email_verified_at) {
        return { held: true, reason: HOLD_REASON.EMAIL_NOT_CONFIRMED,
            until: null };
    }

    if (row.password_changed_at) {
        const until = new Date(
            time(row.password_changed_at) + WITHDRAWAL_HOLD_MS);
        if (until.getTime() > now.getTime()) {
            return { held: true, reason: HOLD_REASON.WITHDRAWALS_PAUSED,
                until };
        }
    }

    return { held: false, reason: null, until: null };

}

/**
 * Express middleware for POST /api/payments/withdrawals. Expects
 * req.userId from authenticate. Fails CLOSED: if the pause cannot
 * be checked, the withdrawal waits.
 */
export function createWithdrawalHoldGuard({ check = withdrawalHold } = {}) {

    return async function withdrawalHoldGuard(req, res, next) {

        let hold;

        try {
            hold = await check(req.userId);
        } catch (error) {
            console.error("[account] withdrawal pause check failed:",
                error && error.message);
            return res.status(503).json({
                success: false, error: "WITHDRAWAL_CHECK_FAILED"
            });
        }

        if (hold && hold.held &&
            hold.reason === HOLD_REASON.EMAIL_NOT_CONFIRMED) {
            return res.status(403).json({
                success: false,
                error: HOLD_REASON.EMAIL_NOT_CONFIRMED
            });
        }

        if (hold && hold.held) {
            return res.status(403).json({
                success: false,
                error: HOLD_REASON.WITHDRAWALS_PAUSED,
                cause: "PASSWORD_RESET",
                until: hold.until.toISOString()
            });
        }

        return next();

    };

}

// ------------------------------------------------------------
// Email verification
// ------------------------------------------------------------

async function issueCode(client, user, { now, secret }) {

    const last = (await client.query(
        `SELECT created_at FROM email_verification_codes
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT 1`,
        [user.id])).rows[0];

    if (last) {
        const elapsed = now.getTime() - time(last.created_at);
        if (elapsed < CODE_RESEND_MS) {
            return {
                sent: false,
                retryAfterSeconds: Math.ceil((CODE_RESEND_MS - elapsed) / 1000)
            };
        }
    }

    await client.query(
        `UPDATE email_verification_codes SET used_at = $2
         WHERE user_id = $1 AND used_at IS NULL`,
        [user.id, now]);

    const code = newCode();

    const inserted = (await client.query(
        `INSERT INTO email_verification_codes
             (user_id, email, code_hash, expires_at, created_at)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [user.id, user.email, codeHash(secret, user.id, user.email, code),
            new Date(now.getTime() + CODE_TTL_MS), now])).rows[0];

    return { sent: true, code, id: inserted.id };

}

async function mailCode(db, mailer, issued, email, log) {

    const result = await deliver(mailer, {
        to: email,
        ...templates.verificationCode({
            code: issued.code, minutes: CODE_TTL_MS / 60_000
        })
    }, log);

    if (result && result.ok === true) {
        return true;
    }

    // Never delivered: take it back, so the once-a-minute wait does
    // not hold the player to a code they never received.
    try {
        await db.query("DELETE FROM email_verification_codes WHERE id = $1",
            [issued.id]);
    } catch {
        // it expires on its own in ten minutes
    }

    return false;

}

/**
 * Sends a new code to the player's current address.
 *
 * @returns {Promise<object>} { success: true, emailMasked,
 *   expiresInSeconds, resendAfterSeconds } or { success: false,
 *   reason, retryAfterSeconds? }
 */
export async function sendVerificationCode(userId, {
    db = pool,
    mailer = defaultMailer(),
    now = new Date(),
    secret = ACCESS_TOKEN_SECRET,
    log = warn
} = {}) {

    if (!mailer.available) {
        return { success: false, reason: RECOVERY_ERROR.MAIL_UNAVAILABLE };
    }

    const step = await inTransaction(db, async (client) => {

        const user = (await client.query(
            `SELECT id, email, email_verified_at FROM users
             WHERE id = $1
             FOR UPDATE`,
            [userId])).rows[0];

        if (!user) {
            return { rollback: true, reason: RECOVERY_ERROR.NOT_FOUND };
        }

        if (user.email_verified_at) {
            return { rollback: true, reason: RECOVERY_ERROR.ALREADY_VERIFIED };
        }

        const issued = await issueCode(client, user, { now, secret });

        if (!issued.sent) {
            return { rollback: true, reason: RECOVERY_ERROR.RESEND_TOO_SOON,
                retryAfterSeconds: issued.retryAfterSeconds };
        }

        return { issued, email: user.email };

    });

    if (!step.issued) {
        return { success: false, reason: step.reason,
            ...(step.retryAfterSeconds
                ? { retryAfterSeconds: step.retryAfterSeconds } : {}) };
    }

    if (!await mailCode(db, mailer, step.issued, step.email, log)) {
        return { success: false, reason: RECOVERY_ERROR.MAIL_FAILED };
    }

    return {
        success: true,
        emailMasked: maskEmail(step.email),
        expiresInSeconds: CODE_TTL_MS / 1000,
        resendAfterSeconds: CODE_RESEND_MS / 1000
    };

}

/**
 * Checks a code. A wrong guess costs one of CODE_MAX_ATTEMPTS.
 *
 * @returns {Promise<object>} { success: true, emailVerified: true }
 *   or { success: false, reason, attemptsLeft? }
 */
export async function verifyEmailCode(userId, codeInput, {
    db = pool,
    now = new Date(),
    secret = ACCESS_TOKEN_SECRET
} = {}) {

    const code = typeof codeInput === "string"
        ? codeInput.replace(/\s+/g, "") : "";

    if (!CODE_PATTERN.test(code)) {
        return { success: false, reason: RECOVERY_ERROR.INVALID_CODE };
    }

    return inTransaction(db, async (client) => {

        const user = (await client.query(
            `SELECT id, email, email_verified_at FROM users
             WHERE id = $1
             FOR UPDATE`,
            [userId])).rows[0];

        if (!user) {
            return { rollback: true, success: false,
                reason: RECOVERY_ERROR.NOT_FOUND };
        }

        if (user.email_verified_at) {
            return { rollback: true, success: true, emailVerified: true };
        }

        const row = (await client.query(
            `SELECT id, email, code_hash, expires_at, attempts, used_at
             FROM email_verification_codes
             WHERE user_id = $1
             ORDER BY created_at DESC
             LIMIT 1
             FOR UPDATE`,
            [user.id])).rows[0];

        if (!row || row.used_at ||
            String(row.email).toLowerCase() !== String(user.email).toLowerCase()) {
            return { rollback: true, success: false,
                reason: RECOVERY_ERROR.NO_CODE };
        }

        if (time(row.expires_at) <= now.getTime()) {
            return { rollback: true, success: false,
                reason: RECOVERY_ERROR.CODE_EXPIRED };
        }

        if (row.attempts >= CODE_MAX_ATTEMPTS) {
            return { rollback: true, success: false,
                reason: RECOVERY_ERROR.CODE_LOCKED, attemptsLeft: 0 };
        }

        if (!sameHex(codeHash(secret, user.id, row.email, code), row.code_hash)) {

            await client.query(
                `UPDATE email_verification_codes
                 SET attempts = attempts + 1
                 WHERE id = $1`,
                [row.id]);

            const attemptsLeft = CODE_MAX_ATTEMPTS - (row.attempts + 1);

            return {
                success: false,
                reason: attemptsLeft > 0
                    ? RECOVERY_ERROR.CODE_WRONG : RECOVERY_ERROR.CODE_LOCKED,
                attemptsLeft
            };

        }

        await client.query(
            "UPDATE email_verification_codes SET used_at = $2 WHERE id = $1",
            [row.id, now]);

        await client.query(
            `UPDATE users SET email_verified_at = $2, updated_at = $2
             WHERE id = $1`,
            [user.id, now]);

        return { success: true, emailVerified: true };

    });

}

/**
 * Changes an UNCONFIRMED address and sends a code to the new one
 * (straight away unless a code went out less than a minute ago).
 * A confirmed address cannot be changed here.
 */
export async function changeEmail(userId, emailInput, {
    db = pool,
    mailer = defaultMailer(),
    now = new Date(),
    secret = ACCESS_TOKEN_SECRET,
    log = warn
} = {}) {

    const email = normaliseEmail(emailInput);

    if (!email) {
        return { success: false, reason: RECOVERY_ERROR.INVALID_EMAIL };
    }

    let step;

    try {

        step = await inTransaction(db, async (client) => {

            const user = (await client.query(
                `SELECT id, email, email_verified_at FROM users
                 WHERE id = $1
                 FOR UPDATE`,
                [userId])).rows[0];

            if (!user) {
                return { rollback: true, reason: RECOVERY_ERROR.NOT_FOUND };
            }

            if (user.email_verified_at) {
                return { rollback: true,
                    reason: RECOVERY_ERROR.ALREADY_VERIFIED };
            }

            if (String(user.email).toLowerCase() !== email) {

                const taken = (await client.query(
                    `SELECT 1 FROM users
                     WHERE LOWER(email) = $1 AND id <> $2`,
                    [email, user.id])).rows.length > 0;

                if (taken) {
                    return { rollback: true,
                        reason: RECOVERY_ERROR.EMAIL_UNAVAILABLE };
                }

                await client.query(
                    `UPDATE users
                     SET email = $2, email_verified_at = NULL, updated_at = $3
                     WHERE id = $1`,
                    [user.id, email, now]);

                // Codes and links that went to the old address die.
                await client.query(
                    `UPDATE email_verification_codes SET used_at = $2
                     WHERE user_id = $1 AND used_at IS NULL`,
                    [user.id, now]);

                await client.query(
                    `UPDATE password_reset_tokens SET used_at = $2
                     WHERE user_id = $1 AND used_at IS NULL`,
                    [user.id, now]);

            }

            if (!mailer.available) {
                return { changed: true, issued: null, retryAfterSeconds: 0 };
            }

            const issued = await issueCode(client,
                { id: user.id, email }, { now, secret });

            return issued.sent
                ? { changed: true, issued }
                : { changed: true, issued: null,
                    retryAfterSeconds: issued.retryAfterSeconds };

        });

    } catch (error) {
        // Lost a race with a sign-up taking the same address.
        if (error && error.code === "23505") {
            return { success: false, reason: RECOVERY_ERROR.EMAIL_UNAVAILABLE };
        }
        throw error;
    }

    if (!step.changed) {
        return { success: false, reason: step.reason };
    }

    const codeSent = step.issued
        ? await mailCode(db, mailer, step.issued, email, log)
        : false;

    return {
        success: true,
        emailMasked: maskEmail(email),
        codeSent,
        retryAfterSeconds: codeSent ? CODE_RESEND_MS / 1000
            : (step.retryAfterSeconds || 0),
        ...(mailer.available ? {} : { mail: RECOVERY_ERROR.MAIL_UNAVAILABLE })
    };

}
