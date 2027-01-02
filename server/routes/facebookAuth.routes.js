import crypto from "crypto";
import express from "express";

import FacebookAuthService, {
    facebookConfig, createGraph, signState, verifyState, dialogUrl,
    NONCE_COOKIE, STATE_TTL_MS
} from "../services/FacebookAuthService.js";
import {
    REFRESH_COOKIE, sessionCookies, parseCookies, serializeCookie,
    cookiePath, useSecureCookies
} from "../config/cookies.js";
import { generateCsrfToken } from "../middleware/csrf.js";

// ============================================================
// /api/auth/facebook (2026-12-07)
// ============================================================
//
//   GET /status    { enabled } - whether to show the button
//   GET /start     to Facebook (?link=1: connect Facebook to the
//                  account whose session cookie this browser holds)
//   GET /callback  back from Facebook: sign in or connect, sync
//                  friends, set the session, back to the app
//
// Every outcome ends with a redirect to the app carrying one word
// in ?fb= (ok, new, linked, cancelled, email_exists, taken,
// already_linked, expired, failed, off). Never a token, never an
// id, never Facebook's error text.

const NONCE_PATH = "/api/auth/facebook";

function nonceCookie(value, env, maxAgeSeconds) {

    // Lax, not Strict: the browser comes back from facebook.com,
    // and a Strict cookie is not sent on that navigation.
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
 * @param {Function} [options.graphFor] - (config) => Graph API; tests
 *        inject a fake so nothing reaches Facebook
 * @param {object} [options.service]
 */
export function createFacebookAuthRouter({
    env = process.env,
    limiter = (req, res, next) => next(),
    graphFor = (config) => createGraph(config),
    service = FacebookAuthService,
    now = () => Date.now()
} = {}) {

    const router = express.Router();

    const back = (res, config, word, cookies = []) => {

        res.set("Cache-Control", "no-store");
        res.setHeader("Set-Cookie", [nonceCookie("", env, 0), refCookie("", env, 0), ...cookies]);

        return res.redirect(302, `${config ? config.appUrl : ""}/?fb=${word}`);

    };

    router.get("/status", (req, res) => {

        res.set("Cache-Control", "no-store");

        return res.json({ success: true, enabled: Boolean(facebookConfig(env)) });

    });

    router.get("/start", limiter, async (req, res) => {

        const config = facebookConfig(env);

        if (!config) {
            return back(res, null, "off");
        }

        let link = null;

        if (req.query.link === "1") {

            // Only the browser holding this player's live session
            // can connect Facebook to their account. The refresh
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

        return res.redirect(302, dialogUrl(config, state));

    });

    router.get("/callback", limiter, async (req, res) => {

        const config = facebookConfig(env);

        if (!config) {
            return back(res, null, "off");
        }

        const state = verifyState(config, req.query.state, now());
        const cookies = parseCookies(req.get("cookie"));

        // A forged, replayed or foreign state, or one started in a
        // different browser: stop before talking to Facebook.
        if (!state || !cookies[NONCE_COOKIE] ||
            cookies[NONCE_COOKIE].length !== state.n.length ||
            !crypto.timingSafeEqual(Buffer.from(cookies[NONCE_COOKIE]), Buffer.from(state.n))) {
            return back(res, config, "expired");
        }

        if (req.query.error || typeof req.query.code !== "string") {
            return back(res, config, "cancelled");
        }

        try {

            const graph = graphFor(config);

            const { accessToken: token, facebookId } =
                await graph.exchangeCode(req.query.code);
            const profile = await graph.me(token, facebookId);

            // Friends are a bonus: a failure here never blocks sign-in.
            const friendIds = await graph.friendIds(token).catch(() => []);

            let outcome;

            if (state.l) {

                const linked = await service.link(state.l, profile);

                if (!linked.ok) {
                    return back(res, config,
                        linked.error === "FACEBOOK_TAKEN" ? "taken" : "already_linked");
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

            await service.syncFriends(outcome.userId, friendIds).catch(() => null);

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

            console.error("[facebook] sign-in failed: " +
                (error && error.message === "FACEBOOK_REFUSED"
                    ? "Facebook refused"
                    : (error && error.name) || "error"));

            if (process.env.FACEBOOK_DEBUG === "1") {
                console.error(error);
            }

            return back(res, config, "failed");

        }

    });

    return router;

}

export default createFacebookAuthRouter;
