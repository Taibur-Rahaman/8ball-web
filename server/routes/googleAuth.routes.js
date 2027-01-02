import crypto from "crypto";
import express from "express";

import GoogleAuthService, {
    googleConfig, createGoogleApi, signState, verifyState, authUrl,
    NONCE_COOKIE, STATE_TTL_MS
} from "../services/GoogleAuthService.js";
import {
    REFRESH_COOKIE, sessionCookies, parseCookies, serializeCookie,
    cookiePath, useSecureCookies
} from "../config/cookies.js";
import { generateCsrfToken } from "../middleware/csrf.js";

// ============================================================
// /auth/google (2026-12-11)
// ============================================================
//
//   GET /status    { enabled } - whether to show the button
//   GET /start     to Google (?link=1: connect Google to the
//                  account whose session cookie this browser holds)
//   GET /callback  back from Google: sign in or connect, set
//                  the session, back to the app
//
// Every outcome ends with a redirect to the app carrying one word
// in ?google= (ok, new, linked, cancelled, email_exists, taken,
// already_linked, expired, failed, off). Never a token, never an
// id, never Google's error text.
//
// ---- WHERE THIS ROUTER IS MOUNTED ----
// The Google Cloud Console client registers exactly one redirect
// URI: https://staging.8ballx.site/auth/google/callback
// (project ball-pool-staging-514411, "8Ball Pool Staging Web").
// So the callback this router serves must live at /auth/google,
// NOT under /api/auth/google - Google rejects any other
// redirect_uri with a 400. server.js therefore mounts this
// router at /auth/google, and ALSO at /api/auth/google so the
// /status check works through the dev proxy and the /api
// topology in the same way Facebook's does. The /api mount's
// /callback will not see the nonce cookie (its path is
// /auth/google, below), so only the /auth/google/callback that
// Google actually calls can complete a sign-in - by design.
// The deploy must proxy /auth/google/ to this server (nginx),
// exactly as it already proxies /api/ - see deploy steps.

const NONCE_PATH = "/auth/google";

function nonceCookie(value, env, maxAgeSeconds) {

    // Lax, not Strict: the browser comes back from
    // accounts.google.com, and a Strict cookie is not sent on
    // that navigation.
    return serializeCookie(NONCE_COOKIE, value, {
        httpOnly: true,
        secure: useSecureCookies(env),
        sameSite: "Lax",
        path: cookiePath(NONCE_PATH, env),
        maxAge: maxAgeSeconds
    });

}

// Affiliate ref (plan §7): captured BEFORE the OAuth redirect
// from ?ref=CODE or the landing page's aff_ref cookie, held
// in an httpOnly cookie scoped to this router's path, and
// consumed at account creation in the callback. Cleared on
// every return to the app.
const REF_COOKIE = "aff_ref";

function refCookie(value, env, maxAgeSeconds) {

    return serializeCookie(REF_COOKIE, value, {
        httpOnly: true,
        secure: useSecureCookies(env),
        sameSite: "Lax",
        path: cookiePath(NONCE_PATH, env),
        maxAge: maxAgeSeconds
    });

}

function presentedRef(req) {

    const fromQuery = typeof req.query.ref === "string"
        ? req.query.ref : null;
    const fromCookie =
        parseCookies(req.get("cookie"))[REF_COOKIE] || null;
    const raw = fromQuery || fromCookie;

    return raw && /^[A-Za-z0-9-]{6,14}$/.test(raw) ? raw : null;

}

/**
 * @param {object} [options]
 * @param {object} [options.env]
 * @param {Function} [options.limiter] - the auth rate limiter, put
 *        on start and callback (not on /status)
 * @param {Function} [options.googleFor] - (config) => Google API; tests
 *        inject a fake so nothing reaches Google
 * @param {object} [options.service]
 */
export function createGoogleAuthRouter({
    env = process.env,
    limiter = (req, res, next) => next(),
    googleFor = (config) => createGoogleApi(config),
    service = GoogleAuthService,
    now = () => Date.now()
} = {}) {

    const router = express.Router();

    const back = (res, config, word, cookies = []) => {

        res.set("Cache-Control", "no-store");
        res.setHeader("Set-Cookie", [nonceCookie("", env, 0), refCookie("", env, 0), ...cookies]);

        return res.redirect(302, `${config ? config.appUrl : ""}/?google=${word}`);

    };

    router.get("/status", (req, res) => {

        res.set("Cache-Control", "no-store");

        return res.json({ success: true, enabled: Boolean(googleConfig(env)) });

    });

    router.get("/start", limiter, async (req, res) => {

        const config = googleConfig(env);

        if (!config) {
            return back(res, null, "off");
        }

        let link = null;

        if (req.query.link === "1") {

            // Only the browser holding this player's live session
            // can connect Google to their account. The refresh
            // cookie is SameSite=Strict, so another site sending
            // the browser here never carries it.
            const cookies = parseCookies(req.get("cookie"));

            link = await service.userIdForRefreshToken(cookies[REFRESH_COOKIE] || null)
                .catch(() => null);

            if (!link) {
                return back(res, config, "expired");
            }

        }

        const nonce = crypto.randomBytes(16).toString("hex");

        const state = signState(config, { n: nonce, l: link, c: req.query.consent === "1" ? 1 : 0, e: now() + STATE_TTL_MS });

        res.set("Cache-Control", "no-store");
        const ref = presentedRef(req);
        res.setHeader("Set-Cookie", [
            nonceCookie(nonce, env, STATE_TTL_MS / 1000),
            ...(ref ? [refCookie(ref, env, STATE_TTL_MS / 1000)] : [])
        ]);

        return res.redirect(302, authUrl(config, state));

    });

    router.get("/callback", limiter, async (req, res) => {

        const config = googleConfig(env);

        if (!config) {
            return back(res, null, "off");
        }

        const state = verifyState(config, req.query.state, now());
        const cookies = parseCookies(req.get("cookie"));

        // A forged, replayed or foreign state, or one started in a
        // different browser: stop before talking to Google.
        if (!state || !cookies[NONCE_COOKIE] ||
            cookies[NONCE_COOKIE].length !== state.n.length ||
            !crypto.timingSafeEqual(Buffer.from(cookies[NONCE_COOKIE]), Buffer.from(state.n))) {
            return back(res, config, "expired");
        }

        if (req.query.error || typeof req.query.code !== "string") {
            return back(res, config, "cancelled");
        }

        try {

            const api = googleFor(config);

            const { accessToken, sub } = await api.exchangeCode(req.query.code);
            const profile = await api.me(accessToken, sub);

            let outcome;

            if (state.l) {

                const linked = await service.link(state.l, profile);

                if (!linked.ok) {
                    return back(res, config,
                        linked.error === "GOOGLE_TAKEN" ? "taken" : "already_linked");
                }

                outcome = { userId: state.l, word: "linked" };

            } else {

                const signed = await service.signIn(profile, {
                    referralCode: cookies[REF_COOKIE] || null,
                    ipAddress: req.ip || null,
                    consent: state.c === 1
                });

                if (!signed.ok) {
                    return back(res, config,
                        signed.error === "EMAIL_EXISTS" ? "email_exists" : signed.error === "CONSENT_REQUIRED" ? "consent" : "failed");
                }

                outcome = { userId: signed.userId, word: signed.created ? "new" : "ok" };

            }

            const session = await service.issueSession(outcome.userId, {
                userAgent: req.get("user-agent") || null,
                ipAddress: req.ip || null
            });

            const csrfToken = generateCsrfToken();

            return back(res, config, outcome.word, sessionCookies({
                refreshToken: session.refreshToken,
                csrfToken,
                env
            }));

        } catch (error) {

            console.error("[google] sign-in failed: " +
                (error && error.message === "GOOGLE_REFUSED"
                    ? "Google refused"
                    : (error && error.name) || "error"));

            if (process.env.GOOGLE_DEBUG === "1") {
                console.error(error);
            }

            return back(res, config, "failed");

        }

    });

    return router;

}

export default createGoogleAuthRouter;
