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
import FriendshipService, { FACEBOOK_ID_PATTERN } from "./FriendshipService.js";

// ============================================================
// FACEBOOK SIGN-IN (2026-12-07)
// ============================================================
//
// "Continue with Facebook", and Facebook friends who play becoming
// friends here automatically.
//
// ---- THE FLOW (OAuth authorization code, server side) ----
//   1. GET /api/auth/facebook/start: a random nonce goes into a
//      short-lived cookie, and the browser is sent to Facebook's
//      dialog with a SIGNED state carrying that nonce.
//   2. Facebook sends the browser back to /callback with a code.
//      The state's signature, expiry and nonce (against the
//      cookie) are checked before anything else happens.
//   3. The code is exchanged for a token server-side (POST body,
//      never a URL, so the secret stays out of request logs),
//      with the app secret; the token never reaches the browser.
//      debug_token then proves the token is valid, unexpired and
//      issued for THIS app - the Facebook mirror of Google's
//      id_token audience/issuer/expiry check - and /me must
//      return the same user id debug_token named. /me gives the
//      player's app-scoped id, name and (if shared) email;
//      /me/friends gives friends who ALSO signed in here with
//      Facebook - Facebook returns no one else.
//   4. Sign in (or create the account), sync friends, set the
//      usual session cookies, and send the browser to the app.
//
// ---- WHAT IT REFUSES TO DO ----
//   - It never attaches Facebook to an existing account because the
//     email matches. That would let whoever controls a Facebook
//     account with your address into your money. An existing player
//     signs in with their password and connects Facebook from the
//     friends screen (the "link" flow), which needs their own live
//     session cookie to start.
//   - It never stores Facebook's token. Only the app-scoped id.
//   - Nothing here touches a wallet beyond creating the empty one
//     every new account gets, exactly as registration does.
//
// Off by default (Step 370): FACEBOOK_LOGIN_ENABLED must be
// exactly "true" AND FACEBOOK_APP_ID / FACEBOOK_APP_SECRET must
// both be set with a usable redirect. Credentials alone never
// switch the public button on - that takes the deliberate flag,
// so Sir can install the Meta app secret, test with app-role
// accounts, and only then open it to players. Until then
// /status says disabled and the login screen keeps its SOON
// badge, exactly as it does today.

export const DEFAULT_GRAPH_VERSION = "v23.0";

/** How long a sign-in attempt may take between start and callback. */
export const STATE_TTL_MS = 10 * 60 * 1000;

/** The cookie holding the nonce between start and callback. */
export const NONCE_COOKIE = "fb_oauth";

/** Always asked for: both are pre-approved for Advanced Access. */
export const BASE_SCOPES = Object.freeze(["public_profile", "email"]);

/**
 * user_friends is NOT pre-approved: for the public it needs App
 * Review (Advanced Access) first, so it is asked for only when
 * FACEBOOK_FRIENDS_ENABLED=true says that review has passed (or
 * while testing with app-role accounts, who may grant it anyway).
 * Login itself must never wait on the friends review.
 */
export const FRIENDS_SCOPE = "user_friends";

/** Back-compat: every scope this service can ever request. */
export const SCOPES = Object.freeze([...BASE_SCOPES, FRIENDS_SCOPE]);

const envFlag = (value) => String(value || "").trim().toLowerCase() === "true";

const GRAPH_TIMEOUT_MS = 8000;

/** Friends pages followed at most (Facebook pages at <= 5000 total). */
const MAX_FRIEND_PAGES = 10;

/**
 * The Facebook settings, or null when sign-in is off.
 */
export function facebookConfig(env = process.env) {

    // The deliberate switch. Anything but exactly "true"
    // (unset, "1", "yes", a typo) keeps sign-in off.
    if (!envFlag(env.FACEBOOK_LOGIN_ENABLED)) {
        return null;
    }

    const appId = String(env.FACEBOOK_APP_ID || "").trim();
    const appSecret = String(env.FACEBOOK_APP_SECRET || "").trim();

    if (!/^[0-9]{5,32}$/.test(appId) || appSecret.length < 16) {
        return null;
    }

    const publicUrl = String(env.APP_PUBLIC_URL || "").trim().replace(/\/+$/, "");

    const redirectUri = String(env.FACEBOOK_REDIRECT_URI || "").trim() ||
        (publicUrl ? `${publicUrl}/api/auth/facebook/callback` : "");

    let redirect = null;
    try {
        redirect = new URL(redirectUri);
    } catch {
        return null;
    }

    // Meta only returns players to an https redirect (localhost
    // aside, for development). An http public redirect would
    // strand every sign-in at Facebook's dialog, so refuse to
    // switch on with one rather than show a broken button.
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(redirect.hostname);
    if (redirect.protocol !== "https:" && !(local && redirect.protocol === "http:")) {
        return null;
    }

    const version = /^v[0-9]{1,2}\.[0-9]$/.test(String(env.FACEBOOK_GRAPH_VERSION || ""))
        ? env.FACEBOOK_GRAPH_VERSION
        : DEFAULT_GRAPH_VERSION;

    const friendsEnabled = envFlag(env.FACEBOOK_FRIENDS_ENABLED);

    return Object.freeze({
        appId,
        appSecret,
        redirectUri,
        version,
        friendsEnabled,
        scopes: Object.freeze(friendsEnabled
            ? [...BASE_SCOPES, FRIENDS_SCOPE]
            : [...BASE_SCOPES]),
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
    return crypto.createHmac("sha256", config.appSecret)
        .update("8ball-facebook-state-v1").digest();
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

export function dialogUrl(config, state) {

    const q = new URLSearchParams({
        client_id: config.appId,
        redirect_uri: config.redirectUri,
        state,
        response_type: "code",
        scope: (config.scopes || BASE_SCOPES).join(",")
    });

    return `https://www.facebook.com/${config.version}/dialog/oauth?${q}`;

}

// ------------------------------------------------------------
// The Graph API
// ------------------------------------------------------------

/**
 * Facebook's API, with every user call carrying appsecret_proof.
 * `fetchImpl` is injectable so tests never reach Facebook.
 */
export function createGraph(config, fetchImpl = globalThis.fetch) {

    const base = `https://graph.facebook.com/${config.version}`;

    const proof = (token) => crypto.createHmac("sha256", config.appSecret)
        .update(token).digest("hex");

    async function request(url, options = {}) {

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), GRAPH_TIMEOUT_MS);

        try {

            const response = await fetchImpl(url, {
                ...options,
                signal: controller.signal
            });
            const body = await response.json().catch(() => null);

            if (!response.ok || !body || body.error) {
                const err = new Error("FACEBOOK_REFUSED");
                err.status = response.status;
                throw err;
            }

            return body;

        } finally {
            clearTimeout(timer);
        }

    }

    // The user token rides in the Authorization header, never the
    // URL. appsecret_proof stays a query parameter: it is an HMAC
    // of the token, not the secret, and Meta documents it there.
    const asUser = (token) => ({
        headers: { Authorization: `Bearer ${token}` }
    });

    return {

        /**
         * Exchange the authorization code for a token, and prove
         * with debug_token that the token is valid, unexpired and
         * issued for THIS app before trusting anything in it -
         * mirroring Google's id_token validation. Returns
         * { accessToken, facebookId }.
         */
        async exchangeCode(code) {

            // POST form, as Google's token call: the app secret
            // and the code stay out of URLs and request logs.
            const body = await request(`${base}/oauth/access_token`, {
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams({
                    client_id: config.appId,
                    redirect_uri: config.redirectUri,
                    client_secret: config.appSecret,
                    code
                })
            });

            if (typeof body.access_token !== "string" || !body.access_token) {
                throw new Error("FACEBOOK_REFUSED");
            }

            const accessToken = body.access_token;

            // debug_token is authorised by the app access token
            // (appId|appSecret) in the header - never a URL.
            const inspected = await request(
                `${base}/debug_token?${new URLSearchParams({ input_token: accessToken })}`,
                asUser(`${config.appId}|${config.appSecret}`));

            const data = inspected && inspected.data;

            // expires_at 0 means the token does not expire.
            if (!data || data.is_valid !== true ||
                String(data.app_id) !== String(config.appId) ||
                !(data.expires_at === 0 ||
                    Number(data.expires_at) * 1000 > Date.now()) ||
                !FACEBOOK_ID_PATTERN.test(String(data.user_id || ""))) {
                throw new Error("FACEBOOK_REFUSED");
            }

            return { accessToken, facebookId: String(data.user_id) };

        },

        /**
         * The player's Facebook profile. The id must match the
         * one debug_token named for this token - a /me answer
         * for anyone else is refused, as Google's userinfo
         * subject must match its id_token.
         */
        async me(token, expectedId) {

            const q = new URLSearchParams({
                fields: "id,name,email",
                appsecret_proof: proof(token)
            });

            const body = await request(`${base}/me?${q}`, asUser(token));

            if (expectedId && String(body.id || "") !== String(expectedId)) {
                throw new Error("FACEBOOK_REFUSED");
            }

            return body;

        },

        /** App-scoped ids of friends who also use this app. */
        async friendIds(token) {

            // No user_friends scope was asked for (App Review
            // pending): do not call the edge at all.
            if (!config.friendsEnabled) {
                return [];
            }

            const q = new URLSearchParams({
                fields: "id",
                limit: "500",
                appsecret_proof: proof(token)
            });

            const ids = [];
            let url = `${base}/me/friends?${q}`;
            let options = asUser(token);

            for (let page = 0; url && page < MAX_FRIEND_PAGES; page += 1) {

                const body = await request(url, options);

                for (const f of Array.isArray(body.data) ? body.data : []) {
                    if (f && FACEBOOK_ID_PATTERN.test(String(f.id))) {
                        ids.push(String(f.id));
                    }
                }

                // Facebook's own next-page link, only ever to
                // itself; our header still authorises each page.
                const next = body.paging && body.paging.next;
                url = typeof next === "string" && next.startsWith("https://graph.facebook.com/")
                    ? next
                    : null;

            }

            return ids;

        }

    };

}

// ------------------------------------------------------------
// Accounts
// ------------------------------------------------------------

/** A legal, probably-free username from a Facebook name. */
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

export default class FacebookAuthService {

    /**
     * Sign in with Facebook, or create the account.
     *
     * @param {{id: string, name?: string, email?: string}} profile
     *        from Graph /me
     * @returns {{ok: true, userId, created: boolean} | {ok: false, error}}
     */
    static async signIn(profile, {
        db = pool,
        referralCode = null,
        ipAddress = null,
        deviceId = null,
        consent = false
    } = {}) {

        const facebookId = String(profile && profile.id || "");

        if (!FACEBOOK_ID_PATTERN.test(facebookId)) {
            return { ok: false, error: "FACEBOOK_REFUSED" };
        }

        const known = await db.query(
            "SELECT id FROM users WHERE facebook_id = $1", [facebookId]);

        if (known.rows.length) {
            return { ok: true, userId: known.rows[0].id, created: false };
        }

        const email = typeof profile.email === "string" &&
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
        // Facebook's email, or keep using Facebook.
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
                    facebook_id, age_confirmed_at, terms_accepted_at,
                    terms_version, created_at, updated_at
                )
                SELECT $1::text, $2::text, $3::text, 1, 0, 1000, $4::text,
                       NOW(), NOW(), $5::text, NOW(), NOW()
                WHERE NOT EXISTS (
                    SELECT 1 FROM users WHERE LOWER(username) = LOWER($1::text)
                )
                ON CONFLICT DO NOTHING
                RETURNING id
                `,
                [username, email || `fb${facebookId}@facebook.invalid`,
                    passwordHash, facebookId, TERMS_VERSION]
            );

            if (made.rows.length) {

                await WalletService.createWallet(made.rows[0].id);

                // Affiliate attribution (plan §7), as Google:
                // ref captured before the OAuth redirect,
                // consumed at creation, guarded.
                const attribution =
                    await AffiliateService
                        .attributeReferralGuarded(db, {
                        referredUserId: made.rows[0].id,
                        code: referralCode,
                        source: "facebook",
                        ipAddress,
                        deviceId
                    });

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

            // Lost to the same Facebook id signing in twice at once?
            const raced = await db.query(
                "SELECT id FROM users WHERE facebook_id = $1", [facebookId]);

            if (raced.rows.length) {
                return { ok: true, userId: raced.rows[0].id, created: false };
            }

        }

        return { ok: false, error: "TRY_AGAIN" };

    }

    /**
     * Connect Facebook to the signed-in player's existing account.
     */
    static async link(userId, profile, { db = pool } = {}) {

        const facebookId = String(profile && profile.id || "");

        if (!FACEBOOK_ID_PATTERN.test(facebookId)) {
            return { ok: false, error: "FACEBOOK_REFUSED" };
        }

        const owner = await db.query(
            "SELECT id FROM users WHERE facebook_id = $1", [facebookId]);

        if (owner.rows.length && owner.rows[0].id !== userId) {
            return { ok: false, error: "FACEBOOK_TAKEN" };
        }

        const updated = await db.query(
            `UPDATE users SET facebook_id = $2, updated_at = NOW()
             WHERE id = $1 AND (facebook_id IS NULL OR facebook_id = $2)
             RETURNING id`,
            [userId, facebookId]
        );

        return updated.rows.length
            ? { ok: true, userId }
            : { ok: false, error: "ALREADY_LINKED" };

    }

    /** Friends on Facebook who play become friends here. */
    static syncFriends(userId, facebookIds, { db = pool } = {}) {
        return FriendshipService.syncFacebookFriends(db, userId, facebookIds);
    }

    /** For the session cookies: who is signed in, from the refresh cookie. */
    static userIdForRefreshToken(token) {
        return AuthService.userIdForRefreshToken(token);
    }

    static issueSession(userId, context) {
        return AuthService.issueSession(userId, context);
    }

}
