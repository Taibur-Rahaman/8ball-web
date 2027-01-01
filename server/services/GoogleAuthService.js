import crypto from "crypto";

import pool from "../config/database.js";
import { TERMS_VERSION } from "../config/legal.js";
import { isReservedUsername }
    from "../../shared/chat/reservedUsernames.js";
import AuthService from "./AuthService.js";
import {
    passwordHashGate, isPasswordHashBusy
} from "./PasswordHashGate.js";
import WalletService from "./WalletService.js";
import AffiliateService from "./AffiliateService.js";
import InviteRewardService from "./InviteRewardService.js";
import { ensureAllowlistedPlatformAdminGuarded }
    from "../auth/PlatformAdminAuthority.js";

// ============================================================
// GOOGLE SIGN-IN (2026-12-11)
// ============================================================
//
// "Continue with Google", mirroring the Facebook sign-in
// (2026-12-07) in FacebookAuthService.js / facebookAuth.routes.js
// as closely as the two providers allow.
//
// ---- THE FLOW (OAuth authorization code, server side) ----
//   1. GET /auth/google/start: a random nonce goes into a
//      short-lived cookie, and the browser is sent to Google's
//      authorization page with a SIGNED state carrying that nonce.
//   2. Google sends the browser back to /callback with a code.
//      The state's signature, expiry and nonce (against the
//      cookie) are checked before anything else happens.
//   3. The code is exchanged for tokens server-side, with the
//      client secret; the tokens never reach the browser. The
//      id_token is validated against Google's tokeninfo endpoint
//      (audience, issuer, expiry, subject), and /userinfo gives
//      the player's subject id, name and (if verified) email.
//   4. Sign in (or create the account), set the usual session
//      cookies, and send the browser to the app.
//
// ---- WHAT IT REFUSES TO DO ----
//   - It never attaches Google to an existing account because the
//     email matches. That would let whoever controls a Google
//     account with your address into your money. An existing player
//     signs in with their password and connects Google from a live
//     session (the "link" flow), which needs their own live
//     session cookie to start.
//   - It never stores Google's tokens. Only the subject id.
//   - It never trusts an email Google has not verified. An
//     unverified address is treated as no address at all.
//   - Nothing here touches a wallet beyond creating the empty one
//     every new account gets, exactly as registration does.
//
// Off unless GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are both set.
//
// ---- THE REDIRECT URI ----
// The Google Cloud Console client "8Ball Pool Staging Web"
// (project ball-pool-staging-514411) registers exactly one
// redirect URI:
//     https://staging.8ballx.site/auth/google/callback
// That is the URI this service sends to Google, and the URI
// Google sends the browser back to. It is NOT /api/auth/google/
// callback: nginx only proxies /api/ (and /socket.io/) to this
// server, so /auth/google/ needs its own proxy location in the
// deploy (see deploy steps). Do not change this URI in code
// without changing the Console client to match - Google rejects
// a redirect_uri_mismatch with a 400 and no sign-in happens.

export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_TOKENINFO_URL = "https://oauth2.googleapis.com/tokeninfo";
export const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";

/** How long a sign-in attempt may take between start and callback. */
export const STATE_TTL_MS = 10 * 60 * 1000;

/** The cookie holding the nonce between start and callback. */
export const NONCE_COOKIE = "google_oauth";

export const SCOPES = Object.freeze(["openid", "email", "profile"]);

const GOOGLE_TIMEOUT_MS = 8000;

/**
 * The Google settings, or null when sign-in is off.
 */
export function googleConfig(env = process.env) {

    const clientId = String(env.GOOGLE_CLIENT_ID || "").trim();
    const clientSecret = String(env.GOOGLE_CLIENT_SECRET || "").trim();

    // A Google OAuth client id always ends in
    // .apps.googleusercontent.com.
    if (!/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(clientId) ||
        clientSecret.length < 16) {
        return null;
    }

    const publicUrl = String(env.APP_PUBLIC_URL || "").trim().replace(/\/+$/, "");

    // The Console-registered redirect URI. GOOGLE_REDIRECT_URI may
    // override it (for a different deployment), but the default
    // must stay exactly this - see the header note.
    const redirectUri = String(env.GOOGLE_REDIRECT_URI || "").trim() ||
        (publicUrl ? `${publicUrl}/auth/google/callback` : "");

    if (!/^https?:\/\//.test(redirectUri)) {
        return null;
    }

    return Object.freeze({
        clientId,
        clientSecret,
        redirectUri,
        // Where the browser goes when it is done. Same origin when
        // APP_PUBLIC_URL is not set.
        appUrl: publicUrl || ""
    });

}

// ------------------------------------------------------------
// Signed values: the OAuth state
// ------------------------------------------------------------

const b64 = (buf) => Buffer.from(buf).toString("base64url");

function stateKey(config) {
    return crypto.createHmac("sha256", config.clientSecret)
        .update("8ball-google-state-v1").digest();
}

export function signState(config, payload) {

    const body = b64(JSON.stringify(payload));
    const mac = crypto.createHmac("sha256", stateKey(config)).update(body).digest();

    return `${body}.${b64(mac)}`;

}

/** The payload, or null for anything forged, mangled or expired. */
export function verifyState(config, state, now = Date.now()) {

    if (typeof state !== "string" || state.length > 1024 || !state.includes(".")) {
        return null;
    }

    const [body, mac] = state.split(".");
    const want = crypto.createHmac("sha256", stateKey(config)).update(body).digest();

    let got;

    try {
        got = Buffer.from(mac, "base64url");
    } catch {
        return null;
    }

    if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) {
        return null;
    }

    let payload;

    try {
        payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    } catch {
        return null;
    }

    if (!payload || typeof payload.n !== "string" || !(payload.e > now)) {
        return null;
    }

    return payload;

}

export function authUrl(config, state) {

    const q = new URLSearchParams({
        client_id: config.clientId,
        redirect_uri: config.redirectUri,
        response_type: "code",
        scope: SCOPES.join(" "),
        state
    });

    return `${GOOGLE_AUTH_URL}?${q}`;

}

// ------------------------------------------------------------
// Google's token + userinfo endpoints
// ------------------------------------------------------------

/**
 * Google's OAuth endpoints, with every call carrying a timeout.
 * `fetchImpl` is injectable so tests never reach Google.
 */
export function createGoogleApi(config, fetchImpl = globalThis.fetch) {

    async function postForm(url, params) {

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), GOOGLE_TIMEOUT_MS);

        try {

            const response = await fetchImpl(url, {
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams(params),
                signal: controller.signal
            });

            const body = await response.json().catch(() => null);

            if (!response.ok || !body || body.error) {
                const err = new Error("GOOGLE_REFUSED");
                err.status = response.status;
                throw err;
            }

            return body;

        } finally {
            clearTimeout(timer);
        }

    }

    async function getJson(url, token) {

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), GOOGLE_TIMEOUT_MS);

        try {

            const response = await fetchImpl(url, {
                headers: { Authorization: `Bearer ${token}` },
                signal: controller.signal
            });

            const body = await response.json().catch(() => null);

            if (!response.ok || !body || body.error) {
                const err = new Error("GOOGLE_REFUSED");
                err.status = response.status;
                throw err;
            }

            return body;

        } finally {
            clearTimeout(timer);
        }

    }

    async function getTokenInfo(idToken) {

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), GOOGLE_TIMEOUT_MS);

        try {

            const url = `${GOOGLE_TOKENINFO_URL}?` +
                new URLSearchParams({ id_token: idToken });

            const response = await fetchImpl(url, { signal: controller.signal });
            const body = await response.json().catch(() => null);

            if (!response.ok || !body || body.error) {
                const err = new Error("GOOGLE_REFUSED");
                err.status = response.status;
                throw err;
            }

            return body;

        } finally {
            clearTimeout(timer);
        }

    }

    return {

        /**
         * Exchange the authorization code for tokens, and validate
         * the id_token against Google before trusting anything in
         * it. Returns { accessToken, sub }.
         */
        async exchangeCode(code) {

            const body = await postForm(GOOGLE_TOKEN_URL, {
                code,
                client_id: config.clientId,
                client_secret: config.clientSecret,
                redirect_uri: config.redirectUri,
                grant_type: "authorization_code"
            });

            if (typeof body.access_token !== "string" ||
                typeof body.id_token !== "string") {
                throw new Error("GOOGLE_REFUSED");
            }

            const info = await getTokenInfo(body.id_token);

            // The id_token must be for THIS client, from Google,
            // unexpired, and carrying a subject.
            if (info.aud !== config.clientId ||
                (info.iss !== "https://accounts.google.com" &&
                    info.iss !== "accounts.google.com") ||
                !(Number(info.exp) * 1000 > Date.now()) ||
                typeof info.sub !== "string" || !info.sub) {
                throw new Error("GOOGLE_REFUSED");
            }

            return { accessToken: body.access_token, sub: info.sub };

        },

        /**
         * The player's Google profile. The subject must match the
         * one the validated id_token carried - a userinfo answer
         * for anyone else is refused.
         */
        async me(accessToken, expectedSub) {

            const body = await getJson(GOOGLE_USERINFO_URL, accessToken);

            if (typeof body.sub !== "string" || body.sub !== expectedSub) {
                throw new Error("GOOGLE_REFUSED");
            }

            return {
                id: body.sub,
                name: typeof body.name === "string" ? body.name : null,
                email: typeof body.email === "string" ? body.email : null,
                emailVerified: body.email_verified === true
            };

        }

    };

}

// ------------------------------------------------------------
// Accounts
// ------------------------------------------------------------

/** A legal, probably-free username from a Google name. */
export function usernameFrom(name, random = () => crypto.randomInt(1000, 10000)) {

    const first = String(name || "").split(/\s+/)[0] || "";
    let stem = first.normalize("NFKD").replace(/[^A-Za-z0-9_]/g, "").slice(0, 20);

    // A profile name must not mint a reserved
    // official-looking username.
    if (stem.length < 3 || isReservedUsername(stem)) {
        stem = "player";
    }

    return `${stem}_${random()}`;

}

/** A Google subject id is opaque text; keep only safe characters for a placeholder address. */
function placeholderEmail(googleId) {
    const safe = String(googleId || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 64);
    return `google${safe}@google.invalid`;
}

export default class GoogleAuthService {

    /**
     * Sign in with Google, or create the account.
     *
     * @param {{id: string, name?: string, email?: string,
     *        emailVerified?: boolean}} profile from userinfo
     * @returns {{ok: true, userId, created: boolean} | {ok: false, error}}
     */
    static async signIn(profile, {
        db = pool,
        referralCode = null,
        ipAddress = null,
        deviceId = null,
        consent = false
    } = {}) {

        const googleId = String(profile && profile.id || "");

        if (googleId.length < 1 || googleId.length > 128) {
            return { ok: false, error: "GOOGLE_REFUSED" };
        }

        const known = await db.query(
            "SELECT id FROM users WHERE google_id = $1", [googleId]);

        if (known.rows.length) {
            // Owner recovery (Wave24-D): a Google-verified
            // allowlisted address earns the durable admin grant.
            if (profile.emailVerified === true) {
                await ensureAllowlistedPlatformAdminGuarded(
                    known.rows[0].id,
                    { db, verifiedEmail: profile.email });
            }
            return { ok: true, userId: known.rows[0].id, created: false };
        }

        // Only a VERIFIED Google email counts. An unverified
        // address is treated as no address at all.
        const email = profile.emailVerified === true &&
            typeof profile.email === "string" &&
            /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email) &&
            profile.email.length <= 100
            ? profile.email.toLowerCase()
            : null;

        if (email) {

            const taken = await db.query(
                "SELECT 1 FROM users WHERE LOWER(email) = LOWER($1)", [email]);

            // Never attach to an existing account by email (header).
            if (taken.rows.length) {
                return { ok: false, error: "EMAIL_EXISTS" };
            }

        }

        // Step503: new OAuth account needs 18+ + terms consent
        // (checkbox before provider redirect, carried in signed
        // state). Existing-account sign-in above is unaffected.
        if (consent !== true) {
            return { ok: false, error: "CONSENT_REQUIRED" };
        }

        // No usable password: a random one nobody knows. The player
        // can set one later through "forgot password" if they gave
        // Google's verified email, or keep using Google.
        // Step 304: placeholder hash through the shared
        // password-hash gate. A shed creates nothing and
        // answers SERVER_BUSY (the route still redirects
        // "failed", as for any refused sign-in).
        let passwordHash;
        try {
            passwordHash = await passwordHashGate.hash(
                crypto.randomBytes(32).toString("hex"), 10);
        } catch (error) {
            if (isPasswordHashBusy(error)) {
                return {
                    ok: false,
                    error: "SERVER_BUSY",
                    retryAfterSeconds: error.retryAfterSeconds
                };
            }
            throw error;
        }

        for (let attempt = 0; attempt < 6; attempt += 1) {

            const username = usernameFrom(profile.name);

            const made = await db.query(
                `
                INSERT INTO users (
                    username, email, password_hash, level, exp, rating,
                    google_id, email_verified_at, age_confirmed_at,
                    terms_accepted_at, terms_version, created_at, updated_at
                )
                SELECT $1::text, $2::text, $3::text, 1, 0, 1000, $4::text,
                       CASE WHEN $5::boolean THEN NOW() ELSE NULL END,
                       NOW(), NOW(), $6::text, NOW(), NOW()
                WHERE NOT EXISTS (
                    SELECT 1 FROM users WHERE LOWER(username) = LOWER($1::text)
                )
                ON CONFLICT DO NOTHING
                RETURNING id
                `,
                [username, email || placeholderEmail(googleId),
                    passwordHash, googleId, Boolean(email), TERMS_VERSION]
            );

            if (made.rows.length) {

                await WalletService.createWallet(made.rows[0].id);

                // Affiliate attribution (plan §7): the ref
                // captured before the OAuth redirect, consumed
                // only now that the account exists. Guarded -
                // a tracking fault never fails sign-in.
                const attribution =
                    await AffiliateService
                        .attributeReferralGuarded(db, {
                        referredUserId: made.rows[0].id,
                        code: referralCode,
                        source: "google_oauth",
                        ipAddress,
                        deviceId
                    });

                if (email) {
                    await ensureAllowlistedPlatformAdminGuarded(
                        made.rows[0].id, { db, verifiedEmail: email });
                }
                // Step460O invite reward (demo window).
                const inviteReward = attribution &&
                    attribution.attributed
                    ? await InviteRewardService
                        .grantForSignupGuarded(db, {
                            referrerUserId:
                                attribution.referrerUserId,
                            referredUserId: made.rows[0].id,
                            flags: attribution.flags || []
                        })
                    : null;

                return { ok: true, userId: made.rows[0].id,
                    created: true,
                    invite: attribution &&
                        attribution.attributed ? {
                            attributed: true,
                            friendAdded:
                                attribution.friendAdded === true,
                            reward: inviteReward
                        } : { attributed: false } };

            }

            // Lost to the same Google id signing in twice at once?
            const raced = await db.query(
                "SELECT id FROM users WHERE google_id = $1", [googleId]);

            if (raced.rows.length) {
                return { ok: true, userId: raced.rows[0].id, created: false };
            }

        }

        return { ok: false, error: "TRY_AGAIN" };

    }

    /**
     * Connect Google to the signed-in player's existing account.
     */
    static async link(userId, profile, { db = pool } = {}) {

        const googleId = String(profile && profile.id || "");

        if (googleId.length < 1 || googleId.length > 128) {
            return { ok: false, error: "GOOGLE_REFUSED" };
        }

        const owner = await db.query(
            "SELECT id FROM users WHERE google_id = $1", [googleId]);

        if (owner.rows.length && owner.rows[0].id !== userId) {
            return { ok: false, error: "GOOGLE_TAKEN" };
        }

        const updated = await db.query(
            `UPDATE users SET google_id = $2, updated_at = NOW()
             WHERE id = $1 AND (google_id IS NULL OR google_id = $2)
             RETURNING id`,
            [userId, googleId]
        );

        if (updated.rows.length &&
            profile.emailVerified === true) {
            await ensureAllowlistedPlatformAdminGuarded(
                userId, { db, verifiedEmail: profile.email });
        }
        return updated.rows.length
            ? { ok: true, userId }
            : { ok: false, error: "ALREADY_LINKED" };

    }

    /** For the session cookies: who is signed in, from the refresh cookie. */
    static userIdForRefreshToken(token) {
        return AuthService.userIdForRefreshToken(token);
    }

    static issueSession(userId, context) {
        return AuthService.issueSession(userId, context);
    }

}
