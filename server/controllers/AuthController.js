import AuthService from "../services/AuthService.js";
import {
    isPasswordHashBusy, passwordHashBusyResponse
} from "../services/PasswordHashGate.js";

import {
    REFRESH_COOKIE,
    sessionCookies,
    clearSessionCookies,
    parseCookies
} from "../config/cookies.js";

import { generateCsrfToken } from "../middleware/csrf.js";

// ============================================================
// AUTH CONTROLLER
// ============================================================
//
// ---- THE REFRESH TOKEN NEVER LEAVES IN A BODY ----
// Phase 6N. Every one of these handlers used to spread the
// service result straight into the response, which put a 30-day
// refresh token into JSON that the browser then wrote to
// localStorage - readable by any script on the page.
//
// It now travels in an HttpOnly cookie and is deleted from the
// body by sendSession() below. That deletion is the load-bearing
// line: setting the cookie while ALSO returning the token would
// have moved it without protecting it.

function requestContext(req) {

    return {
        userAgent: req.get("user-agent") || null,
        ipAddress: req.ip || null
    };

}

/**
 * Step 304: the password-hash gate shed this register/login
 * under load. One fixed 503 shape + Retry-After, identical
 * whether the account exists or not — never a 401 (wrong
 * password) and never counted as one by the login throttle.
 */
function sendBusy(res, error) {

    const busy = passwordHashBusyResponse(error);
    res.setHeader("Retry-After", String(busy.retryAfterSeconds));
    return res.status(busy.status).json(busy.body);

}

/**
 * Sends an authentication result, with the refresh token moved
 * out of the body and into cookies.
 *
 * @param {object} res
 * @param {object} result - from AuthService
 * @param {number} [status]
 */
function sendSession(res, result, status = 200) {

    const { refreshToken, ...safe } = result;

    // A CSRF token is minted per session establishment. Rotating
    // it alongside the refresh token means a stolen CSRF value
    // stops matching as soon as the session refreshes.
    const csrfToken = generateCsrfToken();

    if (refreshToken) {

        res.setHeader("Set-Cookie", sessionCookies({
            refreshToken,
            csrfToken,
            env: process.env
        }));

    }

    return res.status(status).json({
        success: true,

        // The client needs this to echo in the CSRF header. It
        // is not a credential and is readable in the cookie
        // anyway - returning it saves the client a cookie parse
        // on first load.
        csrfToken,

        ...safe
    });

}

/**
 * The refresh token for this request.
 *
 * Cookie only. A body fallback was deliberately NOT kept: it
 * would have meant the token still had to exist in JavaScript
 * somewhere to be put there, which is the entire problem this
 * phase removes.
 *
 * @param {object} req
 * @returns {string|null}
 */
function refreshTokenFrom(req) {

    const cookies = parseCookies(
        req.get ? req.get("cookie") : undefined);

    return cookies[REFRESH_COOKIE] || null;

}

export default class AuthController {

    static async register(req, res) {

        try {

            const {
                username,
                email,
                password,
                country,
                ageConfirmed,
                termsAccepted,
                referralCode,
                deviceId
            } = req.body || {};

            // Invite link capture: the aff_ref cookie set by
            // the client on landing is the fallback when the
            // form carried no code (plan §7).
            const cookieRef = parseCookies(
                req.get ? req.get("cookie") : undefined).aff_ref;
            const presentedRef =
                typeof referralCode === "string" &&
                referralCode.trim() !== ""
                    ? referralCode : cookieRef;

            const result = await AuthService.register({
                username,
                email,
                password,
                country,
                // The 18+ box. Only a JSON true counts; AuthService
                // refuses the account otherwise.
                ageConfirmed: ageConfirmed === true,
                termsAccepted: termsAccepted === true,
                referralCode: presentedRef || null,
                referralSource: presentedRef === cookieRef &&
                    presentedRef
                    ? "link" : "manual",
                deviceId: typeof deviceId === "string"
                    ? deviceId.slice(0, 128) : null,
                ...requestContext(req)
            });

            return sendSession(res, result, 201);

        } catch (error) {

            if (isPasswordHashBusy(error)) {
                return sendBusy(res, error);
            }

            return res.status(400).json({
                success: false,
                message: error.message
            });

        }

    }

    static async login(req, res) {

        try {

            const {
                identifier,
                email,
                username,
                password
            } = req.body || {};

            const result = await AuthService.login({
                identifier:
                    identifier || email || username,
                password,
                ...requestContext(req)
            });

            return sendSession(res, result);

        } catch (error) {

            if (isPasswordHashBusy(error)) {
                return sendBusy(res, error);
            }

            // 401 rather than 400: the request was well-formed,
            // the credentials were not accepted.
            return res.status(401).json({
                success: false,
                message: error.message
            });

        }

    }

    static async refresh(req, res) {

        try {

            const refreshToken = refreshTokenFrom(req);

            const result = await AuthService.refresh({
                refreshToken,
                ...requestContext(req)
            });

            // Rotation is unchanged: AuthService issues a NEW
            // refresh token and marks the old row rotated_to.
            // sendSession simply parks the new one in the cookie,
            // replacing the old value in the same response.
            return sendSession(res, result);

        } catch (error) {

            return res.status(401).json({
                success: false,
                message: error.message
            });

        }

    }

    static async logout(req, res) {

        try {

            // Revoke FIRST, then clear. If the revocation
            // throws, the cookie stays - which is the safe
            // ordering: a cleared cookie with a live server-side
            // row would look logged out while remaining usable
            // by anyone who had captured the token.
            await AuthService.logout(refreshTokenFrom(req));

            res.setHeader("Set-Cookie", clearSessionCookies({
                env: process.env
            }));

            return res.json({ success: true });

        } catch (error) {

            return res.status(400).json({
                success: false,
                message: error.message
            });

        }

    }

    static async logoutAll(req, res) {

        try {

            await AuthService.logoutAll(req.userId);

            res.setHeader("Set-Cookie", clearSessionCookies({
                env: process.env
            }));

            return res.json({ success: true });

        } catch (error) {

            return res.status(400).json({
                success: false,
                message: error.message
            });

        }

    }

    static async me(req, res) {

        try {

            const user = await AuthService.getById(
                req.userId
            );

            if (!user) {

                return res.status(404).json({
                    success: false,
                    message: "User not found."
                });

            }

            return res.json({
                success: true,
                user
            });

        } catch (error) {

            return res.status(400).json({
                success: false,
                message: error.message
            });

        }

    }

}
