// ============================================================
// AUTH CLIENT
// ============================================================
//
// Browser-side authentication.
//
// ---- THE REFRESH TOKEN IS NOT HERE ----
// Phase 6N moved it into an HttpOnly, Secure, SameSite=Strict
// cookie scoped to /api/auth. This file cannot read it, cannot
// write it and never sees it: the browser attaches it to
// /api/auth/refresh by itself, and the server replaces it in the
// response. That is the point - a 30-day credential that mints
// access tokens must not be reachable by a script on the page.
//
// What IS still in localStorage: the 15-minute access token, the
// user id and the username (2026-12-19, Step 184). The access
// token remains script-readable, which is a smaller and
// time-boxed exposure - an XSS gets 15 minutes, not 30 days, and
// cannot renew. The username is the public display name chat
// already shows everyone; it is kept only so the client can tell
// its own messages from other players' (no Report/Block on your
// own), and is never a credential.
//
// Automatic refresh is still owned here so every caller gets the
// same lifecycle:
//   login/reload -> schedule refresh -> rotate -> store new token
//
// Every auth request now sends credentials: "include" so the
// cookie travels, and echoes the CSRF token in a header. See
// server/middleware/csrf.js for why both are needed.

import { API_BASE } from "./apiConfig.js";
import { storedRef, deviceId } from "./affiliateRef.js";

export default class AuthClient {

    static REQUEST_TIMEOUT_MS = 15000;

    // Refresh one minute before normal expiry. This avoids waiting
    // for the exact boundary while a request or socket handshake
    // is in flight.
    static REFRESH_SKEW_MS = 60 * 1000;

    // A temporary network outage must not log a player out. Retry
    // the refresh while the refresh token is still present.
    static REFRESH_RETRY_MS = 5000;

    static _refreshPromise = null;
    static _refreshTimer = null;
    static _tokenListeners = new Set();
    static _expiredListeners = new Set();

    static get accessToken() {
        return typeof localStorage !== "undefined"
            ? localStorage.getItem("accessToken")
            : null;
    }

    /**
     * Always null. Kept as a tombstone rather than deleted.
     *
     * The refresh token lives in an HttpOnly cookie and is
     * unreachable from JavaScript by design. This getter exists
     * so that the guarantee is directly assertable, and so any
     * code still reaching for it gets null instead of silently
     * finding a stale value left behind by an older build.
     */
    static get refreshToken() {
        return null;
    }

    /**
     * Whether a refresh session probably exists.
     *
     * Reads the CSRF cookie, which the server sets and clears
     * alongside the refresh cookie. It is NOT the credential and
     * proves nothing on its own - the server decides - but it is
     * the readable signal that replaces the old "is there a
     * refresh token in localStorage" check.
     */
    static get hasSession() {
        return AuthClient._csrfToken() !== null;
    }

    /**
     * Deletes a refresh token left by a pre-6N build.
     *
     * A browser that used this app before the migration still
     * has a 30-day refresh token sitting in localStorage right
     * now. Shipping the fix does not remove it - only this does.
     *
     * The value is dead server-side the moment the user logs in
     * again (rotation revokes it), but until then it is a live
     * credential in the most readable place on the page, so it
     * is cleared eagerly on load rather than at next login.
     *
     * @returns {boolean} whether anything was removed
     */
    static purgeLegacyStorage() {

        if (typeof localStorage === "undefined") {
            return false;
        }

        if (localStorage.getItem("refreshToken") === null) {
            return false;
        }

        localStorage.removeItem("refreshToken");

        console.warn(
            "[auth] removed a refresh token left in " +
            "localStorage by an older build."
        );

        return true;

    }

    /** The CSRF value to echo, from the cookie the server set. */
    static _csrfToken() {

        if (typeof document === "undefined" || !document.cookie) {
            return null;
        }

        for (const piece of document.cookie.split(";")) {

            const index = piece.indexOf("=");

            if (index < 1) {
                continue;
            }

            if (piece.slice(0, index).trim() !== "csrfToken") {
                continue;
            }

            const value = piece.slice(index + 1).trim();

            return value === "" ? null : decodeURIComponent(value);

        }

        return null;

    }

    static get userId() {
        return typeof localStorage !== "undefined"
            ? localStorage.getItem("userId")
            : null;
    }

    /**
     * The signed-in player's username, or null when it is not
     * known (signed out, or a session stored by a build from
     * before Step 184 that never kept it - the next login,
     * register or refresh fills it in). Display identity only:
     * callers must treat null as "unknown", never as a name.
     */
    static get username() {
        if (typeof localStorage === "undefined") {
            return null;
        }
        const name = localStorage.getItem("username");
        return typeof name === "string" && name.trim() !== ""
            ? name.trim()
            : null;
    }

    static _store(result) {

        // refreshToken is deliberately NOT required here. The
        // server no longer returns one - it sets a cookie - and
        // demanding it would reject every valid response.
        if (!result ||
            !result.accessToken ||
            !result.user ||
            !result.user.id) {

            throw new Error("Authentication response is incomplete.");

        }

        localStorage.setItem(
            "accessToken",
            result.accessToken
        );

        localStorage.setItem(
            "userId",
            result.user.id
        );

        // Step 184: keep the public username beside the id so
        // chat can recognise the player's own messages. A
        // response without one CLEARS any previous player's
        // name instead of leaving it to be mistaken for this
        // session's - unknown identity must stay unknown.
        if (typeof result.user.username === "string" &&
            result.user.username.trim() !== "") {
            localStorage.setItem(
                "username",
                result.user.username.trim()
            );
        } else {
            localStorage.removeItem("username");
        }

        AuthClient.startAutoRefresh();

        for (const listener of AuthClient._tokenListeners) {
            try {
                listener(result.accessToken, result);
            } catch (error) {
                console.error(
                    "[auth] token listener failed:",
                    error
                );
            }
        }

        return result;

    }

    /**
     * Adds a listener for a newly stored access token.
     * Returns an unsubscribe function.
     */
    static onTokenRefreshed(listener) {

        if (typeof listener !== "function") {
            return () => {};
        }

        AuthClient._tokenListeners.add(listener);

        return () => {
            AuthClient._tokenListeners.delete(listener);
        };

    }

    /**
     * Called when automatic refresh can no longer establish a
     * session. Network failures do NOT reach this callback.
     */
    static onSessionExpired(listener) {

        if (typeof listener !== "function") {
            return () => {};
        }

        AuthClient._expiredListeners.add(listener);

        return () => {
            AuthClient._expiredListeners.delete(listener);
        };

    }

    static _notifySessionExpired(error) {

        for (const listener of AuthClient._expiredListeners) {
            try {
                listener(error);
            } catch (listenerError) {
                console.error(
                    "[auth] expiry listener failed:",
                    listenerError
                );
            }
        }

    }

    static _decodeExpiry(token) {

        if (!token || typeof token !== "string") {
            return null;
        }

        try {

            const parts = token.split(".");

            if (parts.length !== 3) {
                return null;
            }

            const base64 =
                parts[1]
                    .replace(/-/g, "+")
                    .replace(/_/g, "/");

            const padded =
                base64 + "=".repeat((4 - base64.length % 4) % 4);

            const json = JSON.parse(
                atob(padded)
            );

            return Number.isFinite(json.exp)
                ? Number(json.exp) * 1000
                : null;

        } catch {

            return null;

        }

    }

    /**
     * Schedules the next refresh from the access token's exp claim.
     * The exp claim is only a scheduling hint - the server remains
     * the authority for token validity.
     */
    static startAutoRefresh() {

        AuthClient.stopAutoRefresh();

        const token = AuthClient.accessToken;

        // The refresh token is in an HttpOnly cookie and cannot
        // be inspected. hasSession reads the CSRF cookie the
        // server sets beside it, which is the readable proxy for
        // "a refresh session exists".
        if (!token || !AuthClient.hasSession) {
            return false;
        }

        const expiresAt = AuthClient._decodeExpiry(token);

        if (!expiresAt) {
            // Test tokens and malformed local sessions have no
            // trustworthy expiry to schedule from. A real JWT
            // produced by the server always has exp.
            return false;
        }

        const delay = Math.max(
            0,
            expiresAt -
            Date.now() -
            AuthClient.REFRESH_SKEW_MS
        );

        AuthClient._refreshTimer = setTimeout(
            () => {

                AuthClient._refreshTimer = null;

                AuthClient.refresh()
                    .catch((error) => {

                        // A network outage is temporary. Keep the
                        // session and try again later.
                        if (error && error.isNetworkError) {
                            AuthClient._scheduleRetry();
                            return;
                        }

                        // A rejected/expired/replayed refresh token
                        // means the session cannot be continued.
                        AuthClient.logout();
                        AuthClient._notifySessionExpired(error);

                    });

            },
            delay
        );

        // Never keep a Node test process alive just for a browser
        // refresh timer. Browsers do not expose unref().
        if (AuthClient._refreshTimer &&
            typeof AuthClient._refreshTimer.unref === "function") {

            AuthClient._refreshTimer.unref();

        }

        return true;

    }

    static _scheduleRetry() {

        AuthClient.stopAutoRefresh();

        if (!AuthClient.hasSession) {
            return;
        }

        AuthClient._refreshTimer = setTimeout(
            () => {

                AuthClient._refreshTimer = null;

                AuthClient.refresh()
                    .catch((error) => {

                        if (error && error.isNetworkError) {
                            AuthClient._scheduleRetry();
                            return;
                        }

                        AuthClient.logout();
                        AuthClient._notifySessionExpired(error);

                    });

            },
            AuthClient.REFRESH_RETRY_MS
        );

        if (AuthClient._refreshTimer &&
            typeof AuthClient._refreshTimer.unref === "function") {

            AuthClient._refreshTimer.unref();

        }

    }

    static stopAutoRefresh() {

        if (AuthClient._refreshTimer !== null) {

            clearTimeout(AuthClient._refreshTimer);
            AuthClient._refreshTimer = null;

        }

    }

    static async _post(path, body) {

        const controller =
            typeof AbortController !== "undefined"
                ? new AbortController()
                : null;

        const timer = controller
            ? setTimeout(
                () => controller.abort(),
                AuthClient.REQUEST_TIMEOUT_MS
            )
            : null;

        let response;

        try {

            const headers = {
                "Content-Type": "application/json"
            };

            // ---- CSRF DOUBLE SUBMIT ----
            //
            // Echoes the value from the readable CSRF cookie. A
            // cross-site page can cause the browser to SEND our
            // cookies but cannot READ them, so it cannot produce
            // this header - which is what makes the pair a proof
            // of same-origin.
            //
            // Absent on the very first login, when no cookie
            // exists yet. That is fine: login and register are
            // not CSRF-protected, precisely because there is
            // nothing to double-submit before a session exists.
            const csrf = AuthClient._csrfToken();

            if (csrf) {
                headers["X-CSRF-Token"] = csrf;
            }

            response = await fetch(
                `${API_BASE}${path}`,
                {
                    method: "POST",
                    headers,
                    body: JSON.stringify(body),

                    // The refresh cookie is HttpOnly, so this is
                    // the ONLY way it reaches the server. In
                    // development the page is :5173 and the API
                    // is :3000 - a different ORIGIN, so this is
                    // required there; in the same-origin
                    // production deployment it is harmless.
                    credentials: "include",

                    signal: controller
                        ? controller.signal
                        : undefined
                }
            );

        } catch (error) {

            const networkError = new Error(
                error && error.name === "AbortError"
                    ? `No response from ${API_BASE} within ` +
                      `${AuthClient.REQUEST_TIMEOUT_MS}ms.`
                    : `Could not reach ${API_BASE}.`
            );

            networkError.isNetworkError = true;
            networkError.cause = error;

            throw networkError;

        } finally {

            if (timer !== null) {
                clearTimeout(timer);
            }

        }

        let data;

        try {
            data = await response.json();
        } catch {
            throw new Error(
                `Request returned invalid JSON (${response.status}).`
            );
        }

        if (!response.ok || !data.success) {

            const error = new Error(
                data.message || `Request failed: ${response.status}`
            );

            error.status = response.status;
            error.code = data.code || null;

            throw error;

        }

        return data;

    }

    static async login(identifier, password) {

        const result = await AuthClient._post(
            "/auth/login",
            { identifier, password }
        );

        AuthClient._store(result);

        console.log(
            "Logged in as",
            result.user.username,
            `(${result.user.id})`
        );

        return result;

    }

    /**
     * @param {object} [options]
     * @param {boolean} [options.ageConfirmed] - the create-account
     *   form's "I'm 18 or older" box. The server refuses the account
     *   unless this is exactly true.
     * @param {string} [options.referralCode] - invite code typed
     *   at signup (plan §7); falls back to the code captured
     *   from an invite link. Attribution only, never money.
     */
    static async register(username, email, password, options = {}) {

        const result = await AuthClient._post(
            "/auth/register",
            {
                username,
                email,
                password,
                ageConfirmed: Boolean(options && options.ageConfirmed === true),
                referralCode: (options && options.referralCode) ||
                    storedRef() || undefined,
                deviceId: deviceId() || undefined
            }
        );

        AuthClient._store(result);

        console.log(
            "Registered",
            result.user.username,
            `(${result.user.id})`
        );

        return result;

    }

    static async refresh() {

        if (AuthClient._refreshPromise) {
            return AuthClient._refreshPromise;
        }

        // No token is read or sent. The browser attaches the
        // HttpOnly refresh cookie to this path by itself, and the
        // server rotates it in the response.
        if (!AuthClient.hasSession) {
            throw new Error("No session to refresh.");
        }

        AuthClient._refreshPromise =
            AuthClient._post("/auth/refresh", {})
                .then((result) => {

                    AuthClient._store(result);

                    return result;

                })
                .finally(() => {

                    AuthClient._refreshPromise = null;

                });

        return AuthClient._refreshPromise;

    }

    /**
     * Clears the local session.
     *
     * Server-side refresh-token revocation is intentionally
     * handled by the existing authenticated logout endpoint.
     * This local operation is used for expiry and login recovery.
     */
    static logout() {

        AuthClient.stopAutoRefresh();

        if (typeof localStorage !== "undefined") {
            localStorage.removeItem("accessToken");
            localStorage.removeItem("userId");
            localStorage.removeItem("username");

            // Nothing writes this any more. Removed anyway so a
            // browser carrying a token from a pre-6N build does
            // not keep it forever - see purgeLegacyStorage().
            localStorage.removeItem("refreshToken");
        }

        console.log("Cleared local session.");

    }

}

export { AuthClient };
